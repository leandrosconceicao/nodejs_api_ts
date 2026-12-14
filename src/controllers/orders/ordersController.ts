import mongoose from "mongoose";
import {z} from "zod";
import { booleanStringValidation, idValidation } from "../../utils/defaultValidations";
import { PeriodQuery } from "../../utils/PeriodQuery";
import { Request, Response, NextFunction } from "express";
import { IOrder, IOrderProduct, IOrderSearchQuery, Orders, OrderStatus, OrderType, orderValidation } from "../../models/Orders";
import ApiResponse from "../../models/base/ApiResponse";
import { isSuperUser } from "../../domain/policies/storePolicy";
import NotFoundError from "../../models/errors/NotFound";
import BadRequestError from "../../models/errors/BadRequest";
import { TERMINAL_DELIVERY_STATUS } from "../../domain/handlers/orders/deliveryTransitions";
import fireAndReport from "../../utils/fireAndReport";
import LogsController from "../logs/logsController";
import { autoInjectable, inject } from "tsyringe";
import IEstablishmentRepository from "../../domain/interfaces/IEstablishmentRepository";
import IOrderRepository from "../../domain/interfaces/IOrderRepository";
import ICloudService from "../../domain/interfaces/ICloudService";
import IUserRepository from "../../domain/interfaces/IUserRepository";
import { deliveryOrdersSearchValidation, deliveryOrdersUpdateValidation, deliveryOrdersValidation, IDeliveryOrder } from "../../domain/types/IDeliveryOrder";
import { OrderDto, PublicOrderDto } from "../../domain/dtos/orders/orders_dto";
import { DeliveryOrderDto } from "../../domain/dtos/orders/delivery_orders_dto";
import { applyCatalogPrices, assertStorePaymentMethod } from "../../domain/handlers/orders/orderPricing";

export var ObjectId = mongoose.Types.ObjectId;

const logControl = new LogsController();

const populateClient = "client";
const popuAccId = "accountDetail";
const popuPayment = "-payments";
const popuOrders = "-orders";
const popuUser = "userCreate";
const popuEstablish = "-establishments";
const popuPass = "-pass";

/**
 * Quantidade, vendido e ticket médio (sem cancelados) e cancelados: a mesma conta do resumo do app.
 * O total de cada pedido é o `subTotal` virtual (produtos, adicionais, taxa de serviço, desconto e entrega).
 */
export function summarizeOrders(orders: Array<{ status?: string, subTotal?: number }>) {
    const valid = orders.filter((o) => o.status !== OrderStatus.cancelled);
    const sold = parseFloat(valid.reduce((a, o) => a + (o.subTotal ?? 0.0), 0.0).toFixed(2));
    return {
        count: orders.length,
        sold,
        average: valid.length ? parseFloat((sold / valid.length).toFixed(2)) : null,
        cancelled: orders.length - valid.length,
    };
}

@autoInjectable()
export default class OrdersController {

    constructor(
        @inject("IEstablishmentRepository") private readonly establishmentRepository: IEstablishmentRepository,
        @inject("IOrderRepository") private readonly orderRepository: IOrderRepository,
        @inject("ICloudService") private readonly cloudService: ICloudService,
        @inject("IUserRepository") private readonly userRepository: IUserRepository
    ) {}


    findOne = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);

            const order = await this.orderRepository.findOne(id);

            // A rota atende também o cliente sem login: dados completos só para a loja do pedido
            const user = req.autenticatedUser;
            const isFromStore = !!user && (isSuperUser(user) || String(order.storeCode) === String(user.storeCode));

            return ApiResponse.success(isFromStore ? new OrderDto(order) : new PublicOrderDto(order)).send(res);
        } catch (e) {
            next(e);
        }
    }

    findAll = async (req: Request, _: Response, next: NextFunction) => {
        try {
            const today = new Date();
            const optionalTo = `${new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999).toISOString()}`;
            const query: Partial<IOrderSearchQuery> = {};
            z.object({
                from: z.string().datetime({offset: true}),
                to: z.string().datetime({offset: true}).default(optionalTo),
                id: idValidation.optional(),
                status: z.nativeEnum(OrderStatus).or(z.array(z.nativeEnum(OrderStatus))).optional(),
                storeCode: idValidation,
                excludeStatus: booleanStringValidation.optional(),
                isPreparation: z.boolean().optional(),
                type: z.nativeEnum(OrderType).or(z.array(z.nativeEnum(OrderType))).optional(),
                accountId: idValidation.optional(),
                createdBy: idValidation.optional(),
                // Busca pelo número do pedido no histórico ("o cliente do pedido 123 voltou")
                pedidosId: z.coerce.number().int().positive().optional(),
            }).transform((val) => {
                query.storeCode = new ObjectId(val.storeCode);

                query.createdAt = new PeriodQuery(val.from, val.to).build();

                if (val.type) {
                    query.orderType = {
                        $in: typeof val.type === "object" ? [...val.type] : [val.type]
                    };
                }

                if (val.id) {
                    query._id = new ObjectId(val.id);
                }

                if (val.accountId) {
                    query.accountId = new ObjectId(val.accountId);
                }

                if (val.createdBy) {
                    query.createdBy = new ObjectId(val.createdBy);
                }

                if (val.pedidosId) {
                    query.pedidosId = val.pedidosId;
                }

                if (val.status) {
                    query.status = val.excludeStatus ? {
                        $nin: typeof val.status === "object" ? [...val.status] : [val.status]
                    } : {
                        $in: typeof val.status === "object" ? [...val.status] : [val.status]
                    };
                }

                if (val.isPreparation) {

                    query.products = {
                        $elemMatch: { setupIsFinished: false, needsPreparation: true },
                    };
                    query.status = {
                        $nin: ["cancelled", "finished"]
                    }

                }


            }).parse(req.query);
            
            req.result = this.orderRepository.findAll(query);
            next();
        } catch (e) {
            next(e);
        }
    }

    /** Resumo do período com os filtros da lista (`findAll`), sem paginação e sem devolver os pedidos. */
    summary = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const filter = req.result.getFilter();
            const orders = await this.orderRepository.forSummary(filter);

            return ApiResponse.success(summarizeOrders(orders)).send(res);
        } catch (e) {
            next(e);
        }
    }

    parsedFindAll = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const orders = OrderDto.toList(req.result);

            return ApiResponse.success(orders).send(res);
        } catch (e) {
            next(e);
        }
    }

    cancelOrder = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);

            const process = await this.orderRepository.delete(id, req.autenticatedUser?.id);

            if (!process)
                throw new NotFoundError("Pedido não localizado");
            
            req.result = process;
            
            next();
        } catch (e) {
            next(e);
        }
    }

    changeSeller = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);
            
            const body = z.object({
                userTo: idValidation
            }).parse(req.body);

            const process = await this.orderRepository.changeSeller(id, body.userTo, req.autenticatedUser?.id);

            return ApiResponse.success(process).send(res);
        } catch (e) {
            next(e);
        }
    }
        
    setPreparation = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);
            const body = z.object({
                isReady: z.boolean(),
                userCode: idValidation,
            }).parse(req.body)

            const process = await this.orderRepository.setPreparation(id, body.userCode, body.isReady);
            
            if (process?.createdBy) {
                await this.notifyUsers(process, body.isReady)
            }

            req.result = {
                isReady: body.isReady,
                order: process
            };
            next();
        } catch (e) {
            next(e);
        }
    }

    newOrder = async (req: Request, res: Response, next: NextFunction)  => {
        try {
            const rawData = orderValidation.parse(req.body);

            await applyCatalogPrices(rawData.storeCode, rawData.products as IOrderProduct[], rawData.orderType);

            await assertStorePaymentMethod(rawData.storeCode, rawData.paymentMethod);

            const order = await this.orderRepository.createOrder(rawData as IOrder);

            const updatedOrder = await this.orderRepository.findOne(`${order._id}`)

            req.result = updatedOrder;

            next();
        } catch (e) {
            next(e);
        }
    }



    static async getOrdersFromAccount(accountId: string) {
        const data = await Orders.find({
            accountId: new ObjectId(accountId),
            status: { $ne: "cancelled" }
        })
            .populate(populateClient)
            .populate(popuAccId, [popuPayment, popuOrders])
            .populate(popuUser, [popuEstablish, popuPass]);
        return data;
    }

    static async getOrdersOnPreparation(req: Request, res: Response, next: NextFunction) {
        try {
            const storeCode = idValidation.parse(req.params.id);
            req.result = storeCode;
            next();
        } catch (e) {
            next(e);
        }
    }

    applyOrderDiscount = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const orderId = idValidation.parse(req.params.id)

            const body = z.object({
                discount: z.number().nonnegative({
                    message: "Informe um valor entre 0 e 100"
                }).max(100, { message: "Informe um valor entre 0 e 100" })
            }).parse(req.body);

            const updateOrder = await this.orderRepository.applyDiscount(orderId, body.discount, req.autenticatedUser?.id);            

            ApiResponse.success(updateOrder).send(res);

        } catch (e) {
            next(e);
        }
    }

    setPreparationBatch = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const body = z.array(z.object({
                isReady: z.boolean(),
                id: idValidation
            }))
            .transform((value) => {
                return value.map((e) => <{isReady: boolean, id: string}>{
                    id: e.id,
                    isReady: e.isReady
                })
            })
            .parse(req.body)

            const orders = await this.orderRepository.setPreparationBatch(req.autenticatedUser?.id ?? "", body)

            await Promise.all(
                orders.map((e) => this.notifyUsers(e.order, e.isReady))
            )

            req.result = orders;

            next();

        } catch (e) {
            next(e);
        }
    }

    requestDeliveryOrders = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const body = {
                storeCode: req.params.storeCode,
                ...req.body
            }
            const data = deliveryOrdersValidation.parse(body);

            // Todo pedido de delivery nasce pendente, aguardando o aceite da loja
            data.status = OrderStatus.pending;

            const orderRequest = await this.orderRepository.requestDeliveryOrder(data as IDeliveryOrder);

            req.result = orderRequest;

            next();

        } catch (e) {
            next(e);
        }
    }
    
    /** Cancela os pendentes vencidos e avisa o cliente pelo Firebase. Falha aqui não impede a consulta. */
    private async expireDeliveryOrders(storeCode: string, id?: string): Promise<void> {
        try {
            const expired = await this.orderRepository.expireDeliveryOrders(storeCode, id);

            expired.forEach((delivery) => fireAndReport(this.cloudService.addDeliveryOrder(storeCode, delivery)));
        } catch (e) {
            fireAndReport(Promise.reject(e));
        }
    }

    findAllDeliveryOrders = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const storeCode = idValidation.parse(req.params.storeCode);

            const data = deliveryOrdersSearchValidation.parse(req.query);

            await this.expireDeliveryOrders(storeCode);
    
            const orderRequest = await this.orderRepository.getDeliveryOrders(storeCode, data);
    
            ApiResponse.success(orderRequest).send(res);
    
        } catch (e) {
            next(e);
        }
    }
    
    findDeliveryOrderById = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const storeCode = idValidation.parse(req.params.storeCode);

            const id = idValidation.parse(req.params.id);
    
            await this.expireDeliveryOrders(storeCode, id);

            // A rota atende também o cliente sem login: ele precisa do código de acompanhamento
            const user = req.autenticatedUser;
            const isFromStore = !!user && (isSuperUser(user) || String(user.storeCode) === storeCode);

            if (!isFromStore) {
                const token = typeof req.query.token === "string" ? req.query.token : "";

                if (!token || !await this.orderRepository.hasDeliveryTrackingToken(storeCode, id, token))
                    throw new NotFoundError("Pedido não localizado");
            }

            const orderRequest = await this.orderRepository.getDeliveryOrderById(storeCode, id);

            const dto = new DeliveryOrderDto(orderRequest);
            // "Pedido nº 123" no acompanhamento e na tela da equipe, depois do aceite
            if (orderRequest.orderId)
                dto.pedidosId = await this.orderRepository.orderNumberOf(String(orderRequest.orderId));

            ApiResponse.success(dto).send(res);

        } catch (e) {
            next(e);
        }

    }

    updateDeliveryOrder = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const storeCode = idValidation.parse(req.params.storeCode);

            const id = idValidation.parse(req.params.id);

            const body = deliveryOrdersUpdateValidation.parse(req.body);

            await this.expireDeliveryOrders(storeCode, id);

            if (body.status === OrderStatus.cancelled)
                throw new BadRequestError("Para cancelar o delivery use a rota de cancelamento (DELETE).");

            const updatedOrder = await this.orderRepository.updateDeliveryOrder(storeCode, id, body, req.autenticatedUser?.id);

            req.result = updatedOrder;

            next();

        } catch (e) {
            next(e);
        }
    }

    /**
     * Cancela o delivery. Se já foi aceito, cancela também o pedido real (com o estorno dos pagamentos)
     * e segue a mesma cadeia do cancelamento de pedido: preparo, fila de impressão e Firebase.
     */
    cancelDeliveryOrder = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const storeCode = idValidation.parse(req.params.storeCode);
            const id = idValidation.parse(req.params.id);

            const deliveryOrder = await this.orderRepository.getDeliveryOrderById(storeCode, id);

            if (TERMINAL_DELIVERY_STATUS.includes(deliveryOrder.status))
                throw new BadRequestError("Status do pedido não permite cancelamento");

            if (!deliveryOrder.orderId) {
                const cancelled = await this.orderRepository.updateDeliveryOrder(storeCode, id, { status: OrderStatus.cancelled });

                fireAndReport(this.cloudService.addDeliveryOrder(storeCode, cancelled));

                return ApiResponse.success(cancelled).send(res);
            }

            const order = await this.orderRepository.delete(deliveryOrder.orderId.toString(), req.autenticatedUser?.id);

            if (!order)
                throw new NotFoundError("Pedido não localizado");

            req.result = order;

            next();

        } catch (e) {
            next(e);
        }
    }

    private async notifyUsers(process: IOrder | null, isReady: boolean) : Promise<void> {
        if (!process) return;

        if (!process.createdBy) return;
        
        const user = await this.userRepository.findOne(process.createdBy?.toString() ?? "");
        if (user?.token) {
            let info;
            if (process.orderType == OrderType.account) {
                info = `conta: ${process?.accountDetail?.description}`;
            } else {
                info = process?.client?.name ? `cliente: ${process?.client?.name}` : 'cliente não informado'
            }
            info += `${isReady ? '' : ', status de preparação foi revertido, verique com o balcão o status do pedido'}`;
            fireAndReport(this.cloudService.notifyUsers(user?.token?.toString(), "Preparação de pedido", `Atenção, pedido: ${process.pedidosId} ${isReady ? 'está pronto' : 'não está pronto'}, ${info}`));
        }
    }

    checkPreparationOrders = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const companies = await this.establishmentRepository.findAll();

            await Promise.all(companies.map((e) => this.cloudService.checkPreparationOrders(e._id?.toString() ?? "", e.diffDaysToCleanPreparation)));

            return ApiResponse.success().send(res);
        } catch (e) {
            next(e);
        }
    }

    sendDataToFirebaseMiddleware = async (req: Request, res: Response, next: NextFunction) => {
        const order = req.result as IDeliveryOrder;
        // O aceite ainda não foi gravado; é publicado depois que o pedido existir
        if (order.status !== OrderStatus.accepted || order.orderId)
            fireAndReport(this.cloudService.addDeliveryOrder(order.storeCode.toString(), order));
        next();
    }

    getClientOrders = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const storeCode = req.params.storeCode;
            const clientPhoneNumber = req.params.phoneNumber;
            
            idValidation.parse(storeCode);

            const query = await this.establishmentRepository.getClientorders(storeCode.toString(), clientPhoneNumber.toString());
            
            return ApiResponse.success(query).send(res);
        } catch (e) {
            next(e);
        }
    }
}
