import { injectable, registry, delay, inject } from "tsyringe";
import IAccountRepository from "../domain/interfaces/IAccountRepository";
import { AccountTotals, Accounts, IAccount, IAccountSearch, IReceiptOrders, IReceiptPayments, Receipt } from "../models/Accounts";
import { ObjectId } from "../controllers/orders/ordersController";
import { Orders } from "../models/Orders";
import { Payments } from "../models/Payments";
import NotFoundError from "../models/errors/NotFound";
import BadRequestError from "../models/errors/BadRequest";


const populateCreated = "created_by";
const round = (value: number) => parseFloat(value.toFixed(2));
const populateEstablish = ["-establishments", "-pass"];

@injectable()
@registry([
    {
        token: `IAccountRepository`,
        useToken: delay(() => MongoAccountRepository)
    }
])
export default class MongoAccountRepository implements IAccountRepository {

    constructor(
        
    ) {}

    addNew(newAccount: IAccount): Promise<IAccount> {
        return Accounts.create(newAccount);
    }

    async accountIsOpen(id: string): Promise<boolean> {
        return (await Accounts.findById(id, {status: -1}))?.status === "open"
    }

    async isClosed(id: string): Promise<boolean> {
        return (await Accounts.findById(id))?.status === "closed"
    }

    update(id: string, data: object): Promise<IAccount | null> {
        return Accounts.findByIdAndUpdate(id, data, {new: true});
    }


    findAll(query: IAccountSearch): Promise<IAccount[]> {
        query.deleted_id = {
            $eq: null
        };
        if (typeof(query.status) === "object") {
            query.status = {
                $in: query.status
            }
        }
        return Accounts.find(query).populate(populateCreated, populateEstablish);
    }
    
    async delete(id: string): Promise<IAccount> {
        
        const checkData = await this.findOne(id);

        if (checkData.payments.length) {
            throw new BadRequestError("Conta não pode ser excluida, conta possui recebimentos");
        }
        if (checkData.orders.length) {
            throw new BadRequestError("Conta não pode ser excluida, conta possui pedidos realizados");
        }
        const account = await Accounts.findByIdAndUpdate(id, {
            deleted_id: id
        })

        return account!;
    }

    async totalsOf(accountIds: string[]): Promise<Map<string, AccountTotals>> {
        const ids = accountIds.map((id) => new ObjectId(id));
        const [orders, payments] = await Promise.all([
            // Só o necessário para o subTotal (virtual): a lista não devolve os produtos
            Orders.find({ accountId: { $in: ids }, status: { $ne: "cancelled" } }, { accountId: 1, products: 1, discount: 1, deliveryTax: 1 }),
            Payments.aggregate<{ _id: unknown, total: number }>([
                { $match: { accountId: { $in: ids } } },
                { $group: { _id: "$accountId", total: { $sum: "$total" } } },
            ]),
        ]);

        const totals = new Map<string, AccountTotals>();
        for (const id of accountIds) {
            const totalOrder = round(orders.filter((o) => String(o.accountId) === id).reduce((a, o) => a + (o.subTotal ?? 0.0), 0.0));
            const totalPayment = round(payments.find((p) => String(p._id) === id)?.total ?? 0.0);
            totals.set(id, { totalOrder, totalPayment, subTotal: round(totalOrder - totalPayment) });
        }
        return totals;
    }

    async findOne(accountId: string): Promise<Receipt> {

        const account = await Accounts.findById(accountId);
        if (!account)
            throw new NotFoundError("Conta não foi localizada")

        const data = await Promise.all([
            Orders.find({
                accountId: new ObjectId(accountId),
                status: {
                    $ne: "cancelled"
                }
            }),
            Payments.find({
                accountId: new ObjectId(accountId)
            }).populate("methodData")
        ])

        const ords = data[0] ?? [];
        const pays = data[1] ?? [];

        const rec = <Receipt>{
            _id: accountId,
            storeCode: account.storeCode,
            description: account.description,
            client: account.client,
            orders: ords.map((e) => <IReceiptOrders>{
                _id: e._id,
                // O app mostra "Pedido Nº 123 · 14:32" no extrato
                pedidosId: e.pedidosId,
                createdAt: e.createdAt,
                discount: e.discount,
                totalProduct: e.totalProduct,
                subTotal: e.subTotal,
                totalTip: parseFloat((e.products.reduce((a, b) => a + (b.totalTip ?? 0.0), 0.0)).toFixed(2)),
                products: e.products,
            }),
            payments: pays.map((el) => <IReceiptPayments> {
                total: el.total,
                description: el.methodData?.description,
                method: el._id
            }),
            allProductsHasTipValue: ords.every((order) => order.products.every((product) => (product.tipValue ?? 0.0) > 0))
        };
        rec.totalTip = parseFloat(rec.orders.reduce((prev, next) => prev + (next.totalTip ?? 0.0), 0.0).toFixed(2));
        rec.totalOrder = parseFloat(rec.orders.reduce((a, b) => a + (b.subTotal ?? 0.0), 0.0).toFixed(2));
        rec.totalProducts = parseFloat(rec.orders.reduce((a, b) => a + (b.totalProduct ?? 0.0), 0.0).toFixed(2));
        rec.totalPayment = parseFloat(rec.payments.reduce((a, b) => a + b.total, 0.0).toFixed(2));
        rec.subTotal = rec.totalOrder - rec.totalPayment;
        return rec;
    }
}