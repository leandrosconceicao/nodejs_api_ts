import "./setup";
import "../src/dependencyInjection";
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { container } from "tsyringe";
import AccountsController from "../src/controllers/accounts/accountsController";
import OrdersController, { summarizeOrders } from "../src/controllers/orders/ordersController";
import { OrderDto } from "../src/domain/dtos/orders/orders_dto";
import { DeliveryOrderDto } from "../src/domain/dtos/orders/delivery_orders_dto";
import MongoAccountRepository from "../src/repository/mongoAccountRepository";
import { Accounts } from "../src/models/Accounts";
import { Orders } from "../src/models/Orders";
import { Payments } from "../src/models/Payments";

const id = () => String(new mongoose.Types.ObjectId());
const response = () => {
    const res: any = { body: undefined, status: () => res, json: (value: any) => { res.body = value; } };
    return res;
};

afterEach(() => mock.restoreAll());

describe("resumo do período (/orders/summary)", () => {
    it("quantidade, vendido e ticket médio sem cancelados; cancelados à parte", () => {
        const summary = summarizeOrders([
            { status: "finished", subTotal: 10.1 },
            { status: "pending", subTotal: 20.2 },
            { status: "cancelled", subTotal: 99 },
        ]);
        assert.deepEqual(summary, { count: 3, sold: 30.3, average: 15.15, cancelled: 1 });
    });

    it("sem pedidos válidos o ticket médio é nulo", () => {
        assert.deepEqual(summarizeOrders([{ status: "cancelled", subTotal: 5 }]), { count: 1, sold: 0, average: null, cancelled: 1 });
        assert.deepEqual(summarizeOrders([]), { count: 0, sold: 0, average: null, cancelled: 0 });
    });

    it("usa os filtros da lista e responde só o resumo", async () => {
        const store = id();
        const ctrl = container.resolve(OrdersController) as any;
        let filter: any;
        ctrl.orderRepository = { findAll: (q: any) => Orders.find(q), forSummary: async (f: any) => { filter = f; return [{ status: "finished", subTotal: 12 }]; } };
        const req: any = { query: { storeCode: store, from: "2026-12-13T00:00:00.000Z", to: "2026-12-13T23:59:59.999Z", pedidosId: "7" } };
        await ctrl.findAll(req, {}, (e?: unknown) => { if (e) throw e; });
        const res = response();
        await ctrl.summary(req, res, (e?: unknown) => { if (e) throw e; });
        assert.equal(String(filter.storeCode), store);
        assert.equal(filter.pedidosId, 7);
        assert.deepEqual(res.body.dados, { count: 1, sold: 12, average: 12, cancelled: 0 });
    });
});

describe("lista de pedidos", () => {
    const list = async (query: object) => {
        const ctrl = container.resolve(OrdersController) as any;
        const req: any = { query: { storeCode: id(), from: "2026-12-13T00:00:00.000Z", ...query } };
        await ctrl.findAll(req, {}, (e?: unknown) => { if (e) throw e; });
        // Num objeto: a consulta do Mongoose é "thenable", e devolvê-la de uma função async a executaria
        return { query: req.result };
    };

    it("filtra pelo número do pedido (vem como texto na URL)", async () => {
        assert.equal((await list({ pedidosId: "123" })).query.getFilter().pedidosId, 123);
        assert.equal((await list({})).query.getFilter().pedidosId, undefined);
        await assert.rejects(list({ pedidosId: "abc" }));
    });

    it("traz só o nome do vendedor e da forma de pagamento", async () => {
        const populate = (await list({})).query._mongooseOptions.populate;
        assert.equal(populate.userCreate.select, "username");
        assert.equal(populate.paymentMethodDetail.select, "description");
    });

    it("o DTO da loja leva só _id e descrição da forma de pagamento", () => {
        const method = { _id: id(), description: "Pix", storeCode: id(), isActive: true };
        const dto = new OrderDto({ products: [], paymentMethodDetail: method } as any);
        assert.deepEqual(dto.paymentMethodDetail, { _id: method._id, description: "Pix" });
        assert.equal(new OrderDto({ products: [] } as any).paymentMethodDetail, undefined);
    });
});

describe("contas", () => {
    it("lista: totais só nas contas abertas, pedidos só das abertas", async () => {
        const [open, closed] = [id(), id()];
        let asked: string[] = [];
        const repo: any = { totalsOf: async (ids: string[]) => { asked = ids; return new Map([[open, { totalOrder: 50, totalPayment: 20, subTotal: 30 }]]); } };
        const ctrl = new AccountsController(repo, {} as any);
        const req: any = { result: [
            { toJSON: () => ({ _id: open, status: "open", description: "Mesa 1" }) },
            { toJSON: () => ({ _id: closed, status: "closed", description: "Mesa 2" }) },
        ] };
        const res = response();
        await ctrl.withOpenTotals(req, res, (e?: unknown) => { if (e) throw e; });
        assert.deepEqual(asked, [open]);
        assert.deepEqual(res.body.dados[0], { _id: open, status: "open", description: "Mesa 1", totalOrder: 50, totalPayment: 20, subTotal: 30 });
        assert.deepEqual(res.body.dados[1], { _id: closed, status: "closed", description: "Mesa 2" });
    });

    it("sem conta aberta na página, não consulta os totais", async () => {
        const repo: any = { totalsOf: async () => assert.fail("não devia consultar") };
        const res = response();
        await new AccountsController(repo, {} as any).withOpenTotals({ result: [{ toJSON: () => ({ _id: id(), status: "closed" }) }] } as any, res, (e?: unknown) => { if (e) throw e; });
        assert.equal(res.body.dados.length, 1);
    });

    it("totais pela mesma conta do extrato: pedidos sem cancelados menos pagamentos", async () => {
        const [a, b] = [id(), id()];
        let filter: any;
        mock.method(Orders, "find", async (f: any) => {
            filter = f;
            return [{ accountId: a, subTotal: 10.1 }, { accountId: a, subTotal: 5.2 }, { accountId: b, subTotal: 7 }];
        });
        mock.method(Payments, "aggregate", async () => [{ _id: a, total: 15.3 }]);
        const totals = await new MongoAccountRepository().totalsOf([a, b]);
        assert.deepEqual(filter.status, { $ne: "cancelled" });
        assert.deepEqual(totals.get(a), { totalOrder: 15.3, totalPayment: 15.3, subTotal: 0 });
        assert.deepEqual(totals.get(b), { totalOrder: 7, totalPayment: 0, subTotal: 7 });
    });

    it("extrato: cada pedido com número e hora", async () => {
        const createdAt = new Date("2026-12-13T14:32:00Z");
        mock.method(Accounts, "findById", async () => ({ storeCode: id(), description: "Mesa 4" }));
        mock.method(Orders, "find", async () => [{ _id: id(), pedidosId: 123, createdAt, products: [], subTotal: 10, totalProduct: 10, discount: 0 }]);
        mock.method(Payments, "find", () => ({ populate: async () => [] }));
        const receipt = await new MongoAccountRepository().findOne(id());
        assert.equal(receipt.orders[0].pedidosId, 123);
        assert.equal(receipt.orders[0].createdAt, createdAt);
    });
});

describe("delivery", () => {
    it("o DTO leva a última atualização (tempo em cada etapa)", () => {
        const updatedAt = new Date("2026-12-13T14:40:00Z");
        const dto = new DeliveryOrderDto({ client: {}, products: [], updatedAt } as any);
        assert.equal(dto.updatedAt, updatedAt);
    });
});
