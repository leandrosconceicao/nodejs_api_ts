import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { container } from "tsyringe";
import { assertDeliveryTransition } from "../src/domain/handlers/orders/deliveryTransitions";
import IOrderRepository from "../src/domain/interfaces/IOrderRepository";
import { OrdersMiddleware } from "../src/middlewares/ordersMiddleware";
import OrdersController from "../src/controllers/orders/ordersController";
import { Establishments } from "../src/models/Establishments";
import { Orders, OrderStatus } from "../src/models/Orders";
import { DeliveryOrders } from "../src/models/orders/delivery_orders";
import { PaymentMethods } from "../src/models/PaymentMethods";
import { Payments } from "../src/models/Payments";
import { Products } from "../src/models/products/Products";
import { AddOnes } from "../src/models/products/AddOnes";

const S = OrderStatus;
const message = (pattern: RegExp) => (e: any) => pattern.test(e?.response?.message ?? "");
const allowed = (from: OrderStatus, to: OrderStatus) => {
    try { assertDeliveryTransition(from, to); return true; } catch { return false; }
};

describe("transições de status do delivery", () => {
    it("pendente só segue para aceito, recusado ou cancelado", () => {
        for (const to of [S.accepted, S.denied, S.cancelled]) assert.ok(allowed(S.pending, to), to);
        for (const to of [S.preparation, S.onTheWay]) assert.ok(!allowed(S.pending, to), to);
    });

    it("depois do aceite só avança, podendo pular etapas", () => {
        assert.ok(allowed(S.accepted, S.preparation));
        assert.ok(allowed(S.accepted, S.onTheWay));
        assert.ok(allowed(S.preparation, S.onTheWay));
        assert.ok(allowed(S.onTheWay, S.finished));
        assert.ok(allowed(S.preparation, S.finished));
    });

    it("não volta etapa, não repete e não recusa pedido aceito", () => {
        assert.ok(!allowed(S.onTheWay, S.preparation));
        assert.ok(!allowed(S.preparation, S.accepted));
        assert.ok(!allowed(S.onTheWay, S.onTheWay));
        assert.ok(!allowed(S.accepted, S.denied));
        assert.ok(!allowed(S.preparation, S.pending));
    });

    it("mantém as mensagens conhecidas", () => {
        assert.throws(() => assertDeliveryTransition(S.preparation, S.preparation), message(/já está em produção/));
        assert.throws(() => assertDeliveryTransition(S.pending, S.preparation), message(/realize o aceite/));
    });

    it("qualquer etapa aberta pode ser cancelada", () => {
        for (const from of [S.accepted, S.preparation, S.onTheWay]) assert.ok(allowed(from, S.cancelled), from);
    });
});

const url = process.env.MONGO_TEST_URL;
const id = () => new mongoose.Types.ObjectId();
const models = [Orders, Payments, DeliveryOrders];

describe("fluxo do delivery (MongoDB)", { skip: url ? false : "defina MONGO_TEST_URL para executar" }, () => {
    before(async () => {
        await mongoose.connect(url!, { dbName: "delivery_flow_test" });
        for (const model of models) await model.init();
    });

    after(async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    beforeEach(async () => {
        mock.restoreAll();
        instance = undefined;
        for (const model of models) await (model as mongoose.Model<any>).deleteMany({});
    });

    let instance: any;
    const repository = () => instance ??= container.resolve<IOrderRepository>("IOrderRepository") as any;

    describe("pedido do cliente", () => {
        const [store, district, product, method] = [id(), id(), id(), id()];
        const request = (extra: object = {}) => ({
            storeCode: store, deliveryDistrictId: String(district), paymentMethod: String(method), status: "pending",
            client: { name: "Ana", phoneNumber: "1", street: "Rua", number: "1", district: "digitado pelo cliente" },
            products: [{ productId: product, productName: "Pizza", quantity: 1, unitPrice: 0.01 }], ...extra,
        }) as any;

        const open = (customerService: boolean) => {
            const fake = {
                services: { delivery: true, customer_service: customerService },
                deliveryDistricts: [{ _id: district, description: "Centro", value: 7 }],
            };
            Object.assign(repository(), { establishmentRepository: { findOne: async () => fake } });
            mock.method(Establishments, "findById", async () => ({ tipValue: 0 }));
            mock.method(Products, "find", async () => [{ _id: product, storeCode: store, preco: 40, addOnes: [] }]);
            mock.method(AddOnes, "find", async () => []);
            mock.method(PaymentMethods, "exists", async () => ({ _id: method }));
        };

        it("loja fechada não recebe pedido", async () => {
            open(false);
            await assert.rejects(repository().requestDeliveryOrder(request()), message(/não está aberto/));
            assert.equal(await DeliveryOrders.countDocuments(), 0);
        });

        it("o bairro do cadastro é gravado e substitui o texto digitado", async () => {
            open(true);
            const created = await repository().requestDeliveryOrder(request());
            const saved = (await DeliveryOrders.findById(created._id).lean())!;
            assert.equal(String(saved.deliveryDistrictId), String(district));
            assert.equal(saved.client.district, "Centro");
            assert.equal(saved.deliveryTax, 7);
            assert.ok(created.trackingToken && created.trackingToken.length >= 20);
            assert.equal((await DeliveryOrders.findById(created._id).select("+trackingToken"))!.trackingToken, created.trackingToken);
        });
    });

    describe("código de acompanhamento", () => {
        const [store, other] = [String(id()), String(id())];
        const seed = async () => {
            const delivery = id();
            await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: new mongoose.Types.ObjectId(store), status: "pending", paymentMethod: id(), products: [], trackingToken: "codigo-secreto", client: { name: "Ana", phoneNumber: "11999999999" } });
            return String(delivery);
        };
        const get = async (delivery: string, { token, user }: { token?: string, user?: object } = {}) => {
            const ctrl = container.resolve(OrdersController);
            let body: any, error: any;
            const res: any = { status: () => res, json: (value: unknown) => { body = value; } };
            const req: any = { params: { storeCode: store, id: delivery }, query: token === undefined ? {} : { token }, autenticatedUser: user };
            await ctrl.findDeliveryOrderById(req, res, (e: unknown) => { error = e; });
            return { error, data: body ? JSON.parse(JSON.stringify(body)).dados : undefined };
        };

        it("sem o código, ou com código errado, o pedido não é localizado", async () => {
            const delivery = await seed();
            for (const token of [undefined, "", "errado", "codigo-secret", "codigo-secreto-"]) {
                const result = await get(delivery, { token });
                assert.equal(result.error?.response?.status, 404, String(token));
                assert.equal(result.data, undefined);
            }
        });

        it("com o código o cliente vê o pedido, sem o código na resposta", async () => {
            const delivery = await seed();
            const { error, data } = await get(delivery, { token: "codigo-secreto" });
            assert.equal(error, undefined);
            assert.equal(data.client.name, "Ana");
            assert.equal("trackingToken" in data, false);
        });

        it("a equipe da loja e o superusuário consultam sem o código; outra loja não", async () => {
            const delivery = await seed();
            for (const user of [{ group_user: "2", storeCode: store }, { group_user: "99", storeCode: other }])
                assert.equal((await get(delivery, { user })).error, undefined);
            assert.equal((await get(delivery, { user: { group_user: "2", storeCode: other } })).error?.response?.status, 404);
        });

        it("o código é gerado na criação e não aparece nas consultas comuns", async () => {
            const delivery = await seed();
            assert.equal((await DeliveryOrders.findById(delivery))!.trackingToken, undefined);
            assert.equal(await repository().hasDeliveryTrackingToken(store, delivery, "codigo-secreto"), true);
            assert.equal(await repository().hasDeliveryTrackingToken(other, delivery, "codigo-secreto"), false);
        });
    });

    describe("alterações de status", () => {
        const create = async (status: string, extra: object = {}) => {
            const [delivery, store] = [id(), id()];
            await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: store, status, paymentMethod: id(), products: [], ...extra });
            const change = (to: any) => repository().updateDeliveryOrder(String(store), String(delivery), { status: to });
            return { delivery, change, status: async () => (await DeliveryOrders.findById(delivery))!.status };
        };

        it("recusado é definitivo", async () => {
            const { change, status } = await create("denied");
            await assert.rejects(change("accepted"), message(/não permite alterações/));
            assert.equal(await status(), "denied");
        });

        it("não volta uma etapa", async () => {
            const { change, status } = await create("onTheWay", { orderId: id() });
            await assert.rejects(change("preparation"), message(/não permitida/));
            assert.equal(await status(), "onTheWay");
        });
    });

    describe("cancelamento", () => {
        const controller = () => container.resolve(OrdersController);
        const run = async (store: object, delivery: object) => {
            const published: any[] = [];
            const removed: any[] = [];
            const cloud = {
                addDeliveryOrder: async (_: string, d: any) => { published.push(d.status); },
                removePreparationOrder: async (o: any) => { removed.push(String(o._id)); },
            };
            const ctrl = controller() as any;
            ctrl.cloudService = cloud;
            const req: any = { params: { storeCode: String(store), id: String(delivery) }, autenticatedUser: { id: String(id()) } };
            let status = 0, error: any;
            const res: any = { status: (c: number) => { status = c; return res; }, json: () => {} };
            const next = (e?: unknown) => { if (e) error = e; };
            await ctrl.cancelDeliveryOrder(req, res, next);
            if (!error && req.result?.orderType !== undefined) {
                const middleware = container.resolve(OrdersMiddleware) as any;
                middleware.cloudService = cloud;
                await middleware.removePreparation(req, res, next);
                await middleware.cancelDeliveryOrder(req, res, next);
            }
            return { error, published, removed, status };
        };

        it("delivery aceito cancela o pedido real, estorna o pagamento e publica o status", async () => {
            const [store, delivery, order, user] = [id(), id(), id(), id()];
            await Orders.collection.insertOne({ _id: order, status: "pending", storeCode: store, orderType: "delivery", products: [] });
            await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: store, status: "preparation", orderId: order, paymentMethod: id(), products: [] });
            await Payments.create({ storeCode: store, orderId: order, method: id(), total: 30, userCreate: user });

            const result = await run(store, delivery);

            assert.equal(result.error, undefined);
            assert.equal((await Orders.findById(order))!.status, "cancelled");
            assert.equal((await DeliveryOrders.findById(delivery))!.status, "cancelled");
            assert.equal((await Payments.find({ orderId: order })).reduce((sum, p) => sum + p.total, 0), 0);
            assert.deepEqual(result.published, ["cancelled"]);
            assert.ok(result.removed.includes(String(order)));
        });

        it("delivery pendente é cancelado e publicado, sem pedido real", async () => {
            const [store, delivery] = [id(), id()];
            await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: store, status: "pending", paymentMethod: id(), products: [] });
            const result = await run(store, delivery);
            assert.equal(result.error, undefined);
            assert.equal((await DeliveryOrders.findById(delivery))!.status, "cancelled");
            assert.deepEqual(result.published, ["cancelled"]);
            assert.equal(await Orders.countDocuments(), 0);
        });

        it("delivery finalizado não pode ser cancelado e o pedido fica como está", async () => {
            const [store, delivery, order] = [id(), id(), id()];
            await Orders.collection.insertOne({ _id: order, status: "finished", storeCode: store, products: [] });
            await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: store, status: "finished", orderId: order, paymentMethod: id(), products: [] });
            const result = await run(store, delivery);
            assert.ok(message(/não permite cancelamento/)(result.error));
            assert.equal((await Orders.findById(order))!.status, "finished");
        });
    });
});
