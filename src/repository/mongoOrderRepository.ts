import { randomBytes, timingSafeEqual } from "crypto";
import { delay, inject, injectable, registry } from "tsyringe";
import IOrderRepository from "../domain/interfaces/IOrderRepository";
import { IOrder, IOrderSearchQuery, Orders, OrderStatus, OrderType } from "../models/Orders";
import NotFoundError from "../models/errors/NotFound";
import mongoose from "mongoose";
import { Users } from "../models/Users";
import ForbiddenAcessError from "../domain/exceptions/ForbiddenAcessError";
import IEstablishmentRepository from "../domain/interfaces/IEstablishmentRepository";
import AccountHandler from "../domain/handlers/orders/accountHandler";
import FrontDeskHandler from "../domain/handlers/orders/frontDeskHandler";
import WithdrawHandler from "../domain/handlers/orders/withdrawHandler";
import IOrderHandler from "../domain/interfaces/IOrderHandler";
import BadRequestError from "../models/errors/BadRequest";
import IAccountRepository from "../domain/interfaces/IAccountRepository";
import { IDeliveryOrder, IDeliveryOrderAggregated, ISearchDeliveryOrder } from "../domain/types/IDeliveryOrder";
import { DeliveryOrders } from "../models/orders/delivery_orders";
import { IProductRepository } from "../domain/interfaces/IProductRepository";
import { IClientBasicInfo } from "../models/Clients";
import { DeliveryHandler } from "../domain/handlers/orders/deliveryHandler";
import { PeriodQuery } from "../utils/PeriodQuery";
import { DeliveryOrderDto } from "../domain/dtos/orders/delivery_orders_dto";
import { applyCatalogPrices, assertStorePaymentMethod } from "../domain/handlers/orders/orderPricing";
import { refundPayments } from "../domain/handlers/payments/refundPayments";
import { inTransaction } from "../utils/transaction";
import { ClientSession } from "mongoose";
import { Payments } from "../models/Payments";
import { PaymentMethods } from "../models/PaymentMethods";
import { CashRegister } from "../models/CashRegister";
import ApiResponse from "../models/base/ApiResponse";
import { assertDeliveryTransition, DELIVERY_DUPLICATE_WINDOW_MS, DELIVERY_PENDING_EXPIRATION_MS, TERMINAL_DELIVERY_STATUS } from "../domain/handlers/orders/deliveryTransitions";

var ObjectId = mongoose.Types.ObjectId;

const populateClient = "client";
const popuAccId = "accountDetail";
const popuPayment = "-payments";
const popuOrders = "-orders";
const popuUser = "userCreate";

@injectable()
@registry([
    {
        token: `IOrderRepository`,
        useToken: delay(() => MongoOrderRepository)
    }
])
export default class MongoOrderRepository implements IOrderRepository {

    constructor(
        @inject("IAccountRepository") private readonly accountRepository : IAccountRepository,
        @inject('IEstablishmentRepository') private readonly establishmentRepository: IEstablishmentRepository,
        @inject("IProductRepository") private readonly productRepository : IProductRepository,
    ) {}

    getDeliveryOrderByOrderId(orderId: string): Promise<IDeliveryOrder | null> {
        return DeliveryOrders.findOne({
            orderId: new ObjectId(orderId)
        })
    }

    async updateDeliveryOrder(storeCode: string, id: string, data: Partial<IDeliveryOrder>, userId?: string): Promise<IDeliveryOrder> {
        
        const deliveryOrder = await DeliveryOrders.findOne({
            _id: new ObjectId(id),
            storeCode: new ObjectId(storeCode)
        });

        if (!deliveryOrder)
            throw new NotFoundError("Pedido não localizado")
        
        if (TERMINAL_DELIVERY_STATUS.includes(deliveryOrder.status))
            throw new BadRequestError(`Status do pedido não permite alterações`)
        
        if (data.status)
            assertDeliveryTransition(deliveryOrder.status, data.status);

        if (data.denialReason && data.status !== OrderStatus.denied)
            throw new BadRequestError("O motivo só pode ser informado ao recusar o pedido.");
        
        if (data.status === OrderStatus.finished && !deliveryOrder?.orderId)
            throw new BadRequestError("Pedido não pode ser finalizado, verifique se o pedido foi aceito.");
        
        // O aceite só é gravado junto com o pedido (acceptDeliveryOrder): se a criação falhar,
        // o delivery continua como estava e pode ser aceito de novo
        if (data.status === OrderStatus.accepted && !data.orderId) {
            deliveryOrder.status = OrderStatus.accepted;
            if (data.client) deliveryOrder.client = data.client;
            return deliveryOrder;
        }

        const update = <Partial<{
            orderId: object,
            status: OrderStatus,
            client: IClientBasicInfo,
            denialReason: string
        }>>{};
        
        if (data.client) update.client = data.client;
        
        if (data.orderId) update.orderId = new ObjectId(data.orderId.toString());
        
        if (data.status) update.status = data.status;

        if (data.denialReason) update.denialReason = data.denialReason;
        
        // A condição de status é repetida na gravação: outra requisição pode ter encerrado o pedido
        const filter = {
            _id: deliveryOrder._id,
            status: { $nin: TERMINAL_DELIVERY_STATUS }
        };
        
        const apply = async (session?: ClientSession) => {
            const updatedOrder = await DeliveryOrders.findOneAndUpdate(filter, update, { new: true, session })
            
            if (!updatedOrder) {
                throw new BadRequestError(`Status do pedido não permite alterações`);
            }

            return updatedOrder;
        };

        if (data.status !== OrderStatus.finished)
            return apply();

        if (!userId)
            throw new BadRequestError("Usuário não identificado para finalizar o pedido.");

        // A finalização e o pagamento são gravados juntos, uma única vez, no caixa de quem finaliza
        return inTransaction(async (session) => {
            const finished = await apply(session);

            const openCash = await CashRegister.findOne({ created_by: new ObjectId(userId), status: "open" }, null, { session });

            if (!openCash)
                throw ApiResponse.forbidden("Usuário não possui caixa aberto");

            await new Payments({
                storeCode: finished.storeCode,
                cashRegisterId: openCash._id,
                userCreate: new ObjectId(userId),
                orderId: finished.orderId,
                method: finished.paymentMethod,
                total: finished.subTotal
            }).save({ session });

            // Entregue: o pedido real sai da fila de produção (a não ser que já tenha sido cancelado)
            await Orders.updateOne(
                { _id: finished.orderId, status: { $ne: OrderStatus.cancelled } },
                { status: OrderStatus.finished, "products.$[].setupIsFinished": true, updated_by: new ObjectId(userId) },
                { session }
            );

            return finished;
        });

    }

    async requestDeliveryOrder(order: IDeliveryOrder): Promise<IDeliveryOrder> {
        
        const store = await this.establishmentRepository.findOne(order.storeCode.toString());

        if (!store.services.delivery)
            throw new BadRequestError("Serviço de delivery não está disponível no momento.");

        // O mesmo controle do aceite: a loja fechada não recebe pedidos novos
        if (!store.services.customer_service)
            throw new BadRequestError("Estabelecimento não está aberto no momento.");

        await assertStorePaymentMethod(order.storeCode.toString(), order.paymentMethod);

        const deliveryDiscrict = store.deliveryDistricts?.find((e) => e._id?.toString() === order.deliveryDistrictId);

        if (!deliveryDiscrict)
            throw new NotFoundError("Bairro selecionado não foi localizado");

        order.deliveryTax = deliveryDiscrict.value;
        // O bairro vem do cadastro da loja, não do texto digitado pelo cliente
        order.client = { ...order.client, district: deliveryDiscrict.description };

        // Barra o envio em duplicidade (duplo clique, reenvio) sem impedir um novo pedido minutos depois
        const duplicated = await DeliveryOrders.exists({
            storeCode: new ObjectId(order.storeCode.toString()),
            "client.phoneNumber": order.client.phoneNumber,
            status: OrderStatus.pending,
            createdAt: { $gte: new Date(Date.now() - DELIVERY_DUPLICATE_WINDOW_MS) }
        });

        if (duplicated)
            throw new BadRequestError("Já recebemos um pedido com este telefone. Aguarde a confirmação da loja.");

        await applyCatalogPrices(order.storeCode.toString(), order.products, OrderType.delivery);

        // O cliente acompanha o pedido com este código; o ID sozinho não dá acesso aos dados pessoais
        order.trackingToken = randomBytes(18).toString("base64url");
        
        const delivery = new DeliveryOrders(order);

        if (order.changeFor !== undefined) {
            const isCash = await PaymentMethods.exists({ _id: String(order.paymentMethod), storeCode: order.storeCode.toString(), isCash: true, deleted: null });

            if (!isCash)
                throw new BadRequestError("Troco só se aplica ao pagamento em dinheiro.");

            if (order.changeFor < (delivery.subTotal ?? 0))
                throw new BadRequestError("O valor para troco deve ser maior ou igual ao total do pedido.");
        }

        return delivery.save();
    }

    async expireDeliveryOrders(storeCode: string, id?: string, now: Date = new Date()): Promise<IDeliveryOrder[]> {
        const candidates = await DeliveryOrders.find({
            storeCode: new ObjectId(storeCode),
            status: OrderStatus.pending,
            createdAt: { $lt: new Date(now.getTime() - DELIVERY_PENDING_EXPIRATION_MS) },
            ...(id && { _id: new ObjectId(id) })
        }).select("_id");

        const expired: IDeliveryOrder[] = [];

        for (const { _id } of candidates) {
            // Cada pedido é cancelado só se ainda estiver pendente: um aceite simultâneo vence
            const cancelled = await DeliveryOrders.findOneAndUpdate(
                { _id, status: OrderStatus.pending },
                { status: OrderStatus.cancelled },
                { new: true }
            );

            if (cancelled) expired.push(cancelled);
        }

        return expired;
    }

    async hasDeliveryTrackingToken(storeCode: string, id: string, token: string): Promise<boolean> {
        const delivery = await DeliveryOrders.findOne({
            _id: new ObjectId(id),
            storeCode: new ObjectId(storeCode),
        }).select("+trackingToken");

        const expected = Buffer.from(delivery?.trackingToken ?? "");
        const received = Buffer.from(token);

        return expected.length > 0 && expected.length === received.length && timingSafeEqual(expected, received);
    }

    async getDeliveryOrderById(storeCode: string, id: string): Promise<IDeliveryOrder> {
        const data = await DeliveryOrders.findOne({
            _id: new ObjectId(id),
            storeCode: new ObjectId(storeCode),
        })
        .populate('paymentMethodDetail')

        if (!data)
            throw new NotFoundError("Pedido não localizado")

        return data;
    }

    forSummary(filter: object): Promise<Array<IOrder>> {
        // Só o necessário para o subTotal (virtual) e o status
        return Orders.find(filter, { status: 1, products: 1, discount: 1, deliveryTax: 1 });
    }

    async orderNumberOf(orderId: string): Promise<number | undefined> {
        return (await Orders.findById(orderId, { pedidosId: 1 }))?.pedidosId;
    }

    getDeliveryOrders = async (storeCode: string, query: Partial<ISearchDeliveryOrder>): Promise<IDeliveryOrderAggregated[]> => {
        const search = <{
            storeCode?: object,
            createdAt?: object,
            orderId?: object,
            status?: string | object,
            paymentMethod?: string | object,
            "client.phoneNumber"?: string
        }>{};

        search.storeCode = new ObjectId(storeCode);

        if (query.status && typeof(query.status) === "string") {
            search.status = query.status;
        }

        if (query.status && typeof(query.status) === "object") {
            search.status = {
                $in: query.status
            }
        }
        
        if (query.from && query.to) {
            search.createdAt = new PeriodQuery(query.from, query.to).build();
        }

        if (query.orderId) {
            search.orderId = new ObjectId(query.orderId);
        }

        if (query.paymentMethod && typeof(query.paymentMethod) === "string") {
            search.paymentMethod = new ObjectId(query.paymentMethod)
        }

        if (query.paymentMethod && typeof(query.paymentMethod) === "object") {
            search.paymentMethod = {
                $in: query.paymentMethod.map((e) => new ObjectId(e))
            }
        }

        if (query.clientPhoneNumber) {
            search["client.phoneNumber"] = query.clientPhoneNumber;
        }
        
        const aggregation : any[] = [
            {
                $match: search
            },
            // Número do pedido real (criado no aceite); pendentes ainda não têm
            {
                $lookup: {
                    from: Orders.collection.name,
                    localField: 'orderId',
                    foreignField: '_id',
                    pipeline: [{ $project: { pedidosId: 1 } }],
                    as: 'realOrder'
                }
            },
            {
                $group: {
                    '_id': '$status',
                    'quantity': { '$sum': 1 },
                    'totalDeliveryTax': { '$sum': '$deliveryTax' },
                    'orders': {
                        '$push': {
                            '_id': '$_id',
                            'client': '$client',
                            'deliveryTax': '$deliveryTax',
                            'paymentMethod': '$paymentMethod',
                            'createdAt': '$createdAt',
                            'updatedAt': '$updatedAt',
                            'products': '$products',
                            'deliveryDistrictId': "$deliveryDistrictId",
                            'subTotal': "$subTotal",
                            'orderId': "$orderId",
                            'storeCode': "$storeCode",
                            'observation': "$observation",
                            // Sem ele, o modelo preenche o padrão (pending) em todo pedido da lista
                            'status': "$status",
                            'changeFor': "$changeFor",
                            'pedidosId': { '$first': '$realOrder.pedidosId' },
                        }
                    }
                }
            },
            {
                $sort: { '_id': 1 }
            },
            {
                $addFields:
                {
                    status: "$_id"
                }
            },
            {
                $project:
                {
                    _id: 0
                }
            }
        ];

        const aggregated = Object.values(OrderStatus).map((status) => <IDeliveryOrderAggregated> {
            status: status,
            quantity: 0,
            totalDeliveryTax: 0,
            totalValue: 0,
            orders: []
        });

        const deliveryOrders = await DeliveryOrders.aggregate<IDeliveryOrderAggregated>(aggregation);

        // O documento do modelo descarta o que não é do schema (o número vem do pedido real)
        const numbers = new Map(deliveryOrders.flatMap((group) => group.orders.map((order: any) => [String(order._id), order.pedidosId as number | undefined])));

        const data = deliveryOrders.map(group => ({
            ...group,
            orders: group.orders.map((order) => new DeliveryOrders(order))
        }));

        data.forEach((e) => {
            e.totalValue = e.orders.reduce((prev, next) => prev + (next?.subTotal ?? 0.0), 0)
            
            e.totalValue = parseFloat(e.totalValue.toFixed(2));

            const statusFilter = aggregated.find((filter) => filter.status == e.status);
    
            if (statusFilter) {
                statusFilter.quantity = e.quantity;
                statusFilter.totalDeliveryTax = e.totalDeliveryTax;
                statusFilter.totalValue = e.totalValue;
                statusFilter.orders = DeliveryOrderDto.toSummaryList(e.orders)
                    .map((dto) => Object.assign(dto, { pedidosId: numbers.get(String(dto._id)) }));
            }
        })

        aggregated
            .sort((a, b) => a.orders.length - b.orders.length)
            .reverse();
        
        return aggregated;
    }

    async setPreparationBatch(updateById: string, orders: { id: string; isReady: boolean; }[]): Promise<{order: IOrder | null, isReady: boolean}[]> {
        // Confere todos antes de atualizar, para não aplicar o lote pela metade
        const ids = [...new Set(orders.map((e) => e.id))];

        if (await Orders.countDocuments({ _id: { $in: ids } }) !== ids.length)
            throw new NotFoundError("Pedido não localizado");

        const updatedOrders = await Promise.all(
            // O cancelado fica como está e não impede os demais do lote
            orders.map((e) => Orders.findOneAndUpdate({ _id: e.id, status: { $ne: OrderStatus.cancelled } }, {
                status: e.isReady ? "finished": "pending",
                "products.$[].setupIsFinished": e.isReady,
                updated_by: new ObjectId(updateById)
            }, {
                new: true
            })
            .populate(populateClient)
            .populate(popuAccId, [popuPayment, popuOrders])
            .populate(popuUser, "username"))
        )

        const changed = updatedOrders.filter((order) => order !== null);

        if (!changed.length)
            throw new BadRequestError("Pedido cancelado não pode ter o preparo alterado");

        return changed.map((order) => {
            return {
                order: order,
                isReady: orders.find((e) => e.id === order._id.toString())?.isReady ?? false
            }
        });
    }

    async manageTipValue(storeCode: string, accountId: string, enabledTip: boolean): Promise<void> {

        const store = await this.establishmentRepository.findOne(storeCode);

        if (enabledTip && !store.tipValue)
            throw new BadRequestError("Taxa de serviço do estabelecimento não está configurada");

        const updateResult = await Orders.updateMany({
            accountId: accountId,
            storeCode: storeCode,
            orderType: OrderType.account
        }, {
            $set: {
                "products.$[].tipValue": enabledTip ? store.tipValue : 0
            }
        });

        if (!updateResult.modifiedCount) {
            throw new BadRequestError('Nenhum dado atualizado, verifique os filtros informados')
        }
    }

    /** Cria o pedido, vincula e marca o delivery como aceito de uma vez, sem permitir um segundo aceite. */
    acceptDeliveryOrder(deliveryOrderId: string, data: IOrder): Promise<IOrder> {
        return inTransaction(async (session) => {
            const order = await this.createOrder(data, session);

            const linked = await DeliveryOrders.updateOne(
                { _id: deliveryOrderId, orderId: null, status: { $nin: [OrderStatus.cancelled, OrderStatus.finished] } },
                { orderId: order._id, status: OrderStatus.accepted, ...(data.client && { client: data.client }) },
                { session },
            );

            if (!linked.modifiedCount)
                throw new BadRequestError("Pedido já aceito ou encerrado");

            return order;
        });
    }

    createOrder = async (data: IOrder, session?: ClientSession): Promise<IOrder> => {

        await this.establishmentRepository.checkOpening(data.storeCode.toString(), data.orderType || OrderType.frontdesk);
        
        await this.establishmentRepository.validateDiscount(data.storeCode.toString(), data.discount);            

        await this.productRepository.validateProducts(data.storeCode.toString(), data.products);

        let handler = this.getInstance(data, session);

        return handler.create();
    }

    async setPreparation(id: string, updateById: string, isReady: boolean): Promise<IOrder> {
        const { matchedCount } = await Orders.updateOne({ _id: id, status: { $ne: OrderStatus.cancelled } }, {
            status: isReady ? "finished": "pending",
            "products.$[].setupIsFinished": isReady,
            updated_by: new ObjectId(updateById)
        });

        const order = await this.findOne(id);

        if (!matchedCount)
            throw new BadRequestError("Pedido cancelado não pode ter o preparo alterado");

        return order;
    }

    /** Cancela o pedido e estorna os pagamentos dele em uma única transação. */
    delete(id: string, updatedById: string): Promise<IOrder | null> {
        return inTransaction(async (session) => {
            const order = await Orders.findByIdAndUpdate(id, {
                status: "cancelled",
                updated_by: new ObjectId(updatedById)
            }, {
                returnDocument: "after",
                session
            });

            if (order)
                await refundPayments({ orderId: order._id }, updatedById, session);

            return order;
        });
    }

    findAll(query: Partial<IOrderSearchQuery>): Promise<Array<IOrder>> {
        // Vendedor e forma de pagamento na linha do histórico: só o nome de cada um
        return Orders.find(query)
            .populate(popuUser, "username")
            .populate("paymentMethodDetail", "description")
    }

    async findOne(id: string): Promise<IOrder> {

        const order = await Orders.findById(id)
            .populate("storeCodeDetail", ["-ownerId", "-pixKey", "-telegramChatId"])
            .populate("paymentMethodDetail")
            .populate("paymentDetail")
            .populate(popuAccId, [popuPayment, popuOrders])
            .populate(popuUser, "username");

        if (!order) {
            throw new NotFoundError("Pedido não localizado");
        }

        for (let product of order.products) {
            if (!product.productId) 
                continue;
            
            product.thumbnail = await this.productRepository.getProductImage(product.productId?.toString() ?? "")
        }

        return order;
    }

    async changeSeller(orderId : string, userIdTo: string, updatedById: string): Promise<IOrder | null> {
        const userTo = await Users.findById(userIdTo);
        if (!userTo) {
            throw new NotFoundError("Vendedor de destino não existe ou não foi localizado");
        }
        if (!userTo.isActive) {
            throw new ForbiddenAcessError("Vendedor de destino não está ativo")
        }
        return Orders.findByIdAndUpdate(orderId, {
            createdBy: new ObjectId(userIdTo),
            updated_by: new ObjectId(updatedById)
        });
    }

    async applyDiscount(orderId: string, discount: number, updatedById: string) {

        const order = await this.findOne(orderId);

        if (!order)
            throw new NotFoundError("Pedido não localizado");

        if (order.status === OrderStatus.finished && order.orderType !== OrderType.account)
            throw new BadRequestError("Não é possível aplicar desconto em pedidos finalizados.")
        
        if (discount > 0) {
            await this.establishmentRepository.validateDiscount(order.storeCode.toString(), discount);
            discount = discount / 100
        }

        return Orders.findOneAndUpdate({
            _id: new ObjectId(orderId),
        }, {
            discount: discount,
            discountBy: new ObjectId(updatedById),
            updated_by: new ObjectId(updatedById),
        }, {
            new: true
        });
    }

    getOrdersFromAccount(accountId: string): Promise<Array<IOrder>> {
        return Orders.find({
            accountId: new ObjectId(accountId),
            status: {$ne: "cancelled"}
        })
        .populate(populateClient)
        .populate(popuAccId, [popuPayment, popuOrders])
        .populate(popuUser, "username");
    }

    private getInstance = (data: IOrder, session?: ClientSession) : IOrderHandler => {
        switch (data.orderType) {
            case OrderType.frontdesk: 
                return new FrontDeskHandler(data);
            case OrderType.account:
                return new AccountHandler(data, this.accountRepository, this.establishmentRepository);
            case OrderType.withdraw:
                return new WithdrawHandler(data);
            case OrderType.delivery:
                return new DeliveryHandler(data, session);
            default:
                throw new Error("Not Implemented")
        }
    }
}