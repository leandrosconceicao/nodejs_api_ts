import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { container } from "tsyringe";
import { assertDeliveryTransition } from "../src/domain/handlers/orders/deliveryTransitions";
import { expiredKeys } from "../src/utils/cloud/expiredKeys";
import { deliveryOrdersValidation } from "../src/domain/types/IDeliveryOrder";
import IOrderRepository from "../src/domain/interfaces/IOrderRepository";
import { OrdersMiddleware } from "../src/middlewares/ordersMiddleware";
import OrdersController from "../src/controllers/orders/ordersController";
import { Establishments } from "../src/models/Establishments";
import { CashRegister } from "../src/models/CashRegister";
import { Orders, OrderStatus } from "../src/models/Orders";
import { DeliveryOrders } from "../src/models/orders/delivery_orders";
import { PaymentMethods } from "../src/models/PaymentMethods";
import { Payments } from "../src/models/Payments";
import { Products } from "../src/models/products/Products";
import { AddOnes } from "../src/models/products/AddOnes";
import NotFoundError from "../src/models/errors/NotFound";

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

describe("dados do cliente no pedido de delivery", () => {
    const product = { productId: "aaaaaaaaaaaaaaaaaaaaaaaa", productName: "Pizza", quantity: 1, unitPrice: 1 };
    const client = { name: "Ana Souza", phoneNumber: "11999999999", address: "Rua A", city: "SP", district: "Centro", number: "10", state: "SP", zipCode: "01001000" };
    const parse = (extra: object, order: object = {}) => deliveryOrdersValidation.safeParse({
        storeCode: "aaaaaaaaaaaaaaaaaaaaaaaa", paymentMethod: "bbbbbbbbbbbbbbbbbbbbbbbb", deliveryDistrictId: "cccccccccccccccccccccccc",
        products: [product], client: { ...client, ...extra }, ...order,
    }).success;

    it("observação até 300 caracteres; troco positivo", () => {
        assert.ok(parse({}, { observation: "x".repeat(300), changeFor: 50 }));
        for (const bad of [{ observation: "x".repeat(301) }, { changeFor: 0 }, { changeFor: -5 }, { changeFor: "50" }])
            assert.equal(parse({}, bad), false, JSON.stringify(bad));
    });

    it("aceita o que o app envia e barra vazio, telefone inválido e texto gigante", () => {
        assert.ok(parse({}));
        assert.ok(parse({ number: "S/N", complement: undefined }));
        for (const bad of [{ name: " " }, { name: "A" }, { phoneNumber: "123" }, { phoneNumber: "11 99999-9999" }, { address: "" },
            { name: "x".repeat(101) }, { address: "x".repeat(151) }, { complement: "x".repeat(101) }])
            assert.equal(parse(bad), false, JSON.stringify(bad));
    });
});

describe("impressão ao aceitar o delivery", () => {
    it("pede o comprovante de entrega e segue a rota; loja sem impressora de entrega não trava", async () => {
        const [store, delivery, order] = [id(), id(), id()];
        const spools: any[] = [];
        const middleware = container.resolve(OrdersMiddleware) as any;
        middleware.orderRepository = { acceptDeliveryOrder: async () => ({ _id: order }) };
        middleware.cloudService = {
            addDeliveryOrder: async () => {},
            pushSpoolData: async (spool: any) => { spools.push(spool); throw new NotFoundError("Fila de impressão não está habilitada"); },
        };
        const req: any = { result: { _id: delivery, storeCode: store, status: "accepted", client: {}, products: [] } };
        let passed = false;
        await middleware.manageDeliveryOrder(req, {}, () => { passed = true; });
        await new Promise((r) => setImmediate(r));
        assert.ok(passed);
        assert.equal(String(req.result._id), String(order));
        assert.deepEqual(spools.map((s) => [s.type, s.deliveryId]), [["delivery", String(delivery)]]);
    });
});

describe("limpeza dos nós do Firebase", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    it("remove só os nós com data mais antiga que o prazo", () => {
        const nodes = {
            velho: { createdAt: "2026-11-01T00:00:00Z" },
            recente: { createdAt: "2026-12-09T00:00:00Z" },
            semData: {},
            invalida: { createdAt: "abc" },
        };
        assert.deepEqual(expiredKeys(nodes, 7, now), ["velho"]);
        assert.deepEqual(expiredKeys(null, 7, now), []);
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

        const open = (customerService: boolean, cash = false) => {
            const fake = {
                services: { delivery: true, customer_service: customerService },
                deliveryDistricts: [{ _id: district, description: "Centro", value: 7 }],
            };
            Object.assign(repository(), { establishmentRepository: { findOne: async () => fake } });
            mock.method(Establishments, "findById", async () => ({ tipValue: 0 }));
            mock.method(Products, "find", async () => [{ _id: product, storeCode: store, preco: 40, addOnes: [] }]);
            mock.method(AddOnes, "find", async () => []);
            // a consulta de dinheiro (isCash) só acerta quando a forma é de dinheiro
            mock.method(PaymentMethods, "exists", async (filter: any) => filter.isCash && !cash ? null : { _id: method });
        };

        it("loja fechada não recebe pedido", async () => {
            open(false);
            await assert.rejects(repository().requestDeliveryOrder(request()), message(/não está aberto/));
            assert.equal(await DeliveryOrders.countDocuments(), 0);
        });

        it("envio duplicado do mesmo telefone é barrado; outro telefone ou pedido antigo passa", async () => {
            open(true);
            await repository().requestDeliveryOrder(request());
            await assert.rejects(repository().requestDeliveryOrder(request()), message(/Já recebemos um pedido/));
            const other = request();
            other.client.phoneNumber = "11888888888";
            await repository().requestDeliveryOrder(other);
            // createdAt é imutável no modelo: o atraso é gravado direto na coleção
            await DeliveryOrders.collection.updateMany({}, { $set: { createdAt: new Date(Date.now() - 3 * 60_000) } });
            await repository().requestDeliveryOrder(request());
            assert.equal(await DeliveryOrders.countDocuments(), 3);
        });

        it("a lista da equipe vem sem produtos, com o status de cada pedido e totais corretos; o detalhe continua completo", async () => {
        const store = id();
        const base = { storeCode: store, status: "pending", paymentMethod: id(), deliveryTax: 5, client: { name: "Ana" },
            products: [{ productId: id(), quantity: 2, unitPrice: 10 }] };
        const first = (await DeliveryOrders.collection.insertMany([{ ...base, createdAt: new Date() }, { ...base, createdAt: new Date() }, { ...base, status: "finished", createdAt: new Date() }])).insertedIds[0];
        const groups = await repository().getDeliveryOrders(String(store), {});
        const pending = groups.find((g: any) => g.status === "pending");
        assert.equal(pending.quantity, 2);
        assert.equal(pending.totalValue, 50);
        assert.ok(pending.orders.every((o: any) => o.products.length === 0 && o.subTotal === 25 && o.client.name === "Ana"));
        // cada pedido traz o próprio status, não o padrão do modelo
        assert.ok(pending.orders.every((o: any) => o.status === "pending"));
        assert.deepEqual(groups.find((g: any) => g.status === "finished").orders.map((o: any) => o.status), ["finished"]);
        assert.equal((await repository().getDeliveryOrderById(String(store), String(first))).products.length, 1);
    });

    it("lista e detalhe trazem o número do pedido real, o troco e a última atualização", async () => {
        const store = id();
        const order = id();
        await Orders.collection.insertOne({ _id: order, storeCode: store, pedidosId: 42, products: [], status: "pending" });
        const base = { storeCode: store, paymentMethod: id(), deliveryTax: 5, client: { name: "Ana" }, products: [], createdAt: new Date(), updatedAt: new Date() };
        const accepted = (await DeliveryOrders.collection.insertOne({ ...base, status: "accepted", orderId: order, changeFor: 50 })).insertedId;
        await DeliveryOrders.collection.insertOne({ ...base, status: "pending" });

        const groups = await repository().getDeliveryOrders(String(store), {});
        const [inList] = groups.find((g: any) => g.status === "accepted").orders;
        assert.equal(inList.pedidosId, 42);
        assert.equal(inList.changeFor, 50);
        assert.ok(inList.updatedAt instanceof Date);
        // pendente ainda não tem pedido real
        assert.equal(groups.find((g: any) => g.status === "pending").orders[0].pedidosId, undefined);

        const ctrl = container.resolve(OrdersController);
        let body: any;
        const res: any = { status: () => res, json: (value: unknown) => { body = value; } };
        const req: any = { params: { storeCode: String(store), id: String(accepted) }, query: {}, autenticatedUser: { storeCode: String(store), group_user: "1" } };
        await ctrl.findDeliveryOrderById(req, res, (e: unknown) => { throw e; });
        assert.equal(body.dados.pedidosId, 42);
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

    describe("expiração dos pendentes", () => {
        const now = new Date("2026-12-10T15:00:00Z");
        const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
        const seed = async (status: string, minutes: number, store: object) => {
            const delivery = id();
            await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: store, status, createdAt: ago(minutes), paymentMethod: id(), products: [], client: { name: "Ana" } });
            return delivery;
        };
        const statusOf = async (delivery: object) => (await DeliveryOrders.findById(delivery))!.status;

        it("cancela só o pendente com mais de 30 minutos, da loja consultada", async () => {
            const [store, other] = [id(), id()];
            const old = await seed("pending", 31, store);
            const edge = await seed("pending", 30, store);
            const recent = await seed("pending", 5, store);
            const accepted = await seed("accepted", 120, store);
            const foreign = await seed("pending", 120, other);

            const expired = await repository().expireDeliveryOrders(String(store), undefined, now);

            assert.deepEqual(expired.map((e: any) => String(e._id)), [String(old)]);
            assert.equal(await statusOf(old), "cancelled");
            assert.equal(await statusOf(edge), "pending");
            assert.equal(await statusOf(recent), "pending");
            assert.equal(await statusOf(accepted), "accepted");
            assert.equal(await statusOf(foreign), "pending");
        });

        it("com o ID, só aquele pedido; repetir não cancela de novo", async () => {
            const store = id();
            const [first, second] = [await seed("pending", 40, store), await seed("pending", 50, store)];
            assert.equal((await repository().expireDeliveryOrders(String(store), String(first), now)).length, 1);
            assert.equal(await statusOf(second), "pending");
            assert.equal((await repository().expireDeliveryOrders(String(store), String(first), now)).length, 0);
        });

        it("pedido aceito no mesmo instante não é cancelado", async () => {
            const store = id();
            const delivery = await seed("pending", 40, store);
            const original = DeliveryOrders.find.bind(DeliveryOrders);
            mock.method(DeliveryOrders, "find", (...args: any[]) => {
                const query = (original as any)(...args);
                const select = query.select.bind(query);
                query.select = async (fields: string) => {
                    const found = await select(fields);
                    await DeliveryOrders.updateOne({ _id: delivery }, { status: "accepted" });
                    return found;
                };
                return query;
            });
            assert.deepEqual(await repository().expireDeliveryOrders(String(store), undefined, now), []);
            assert.equal(await statusOf(delivery), "accepted");
        });

        const get = async (store: object, delivery: object) => {
            const published: any[] = [];
            const ctrl = container.resolve(OrdersController) as any;
            ctrl.cloudService = { addDeliveryOrder: async (_: string, d: any) => { published.push(d.status); } };
            const res: any = { status: () => res, json: () => {} };
            let error: any;
            await ctrl.findDeliveryOrderById({ params: { storeCode: String(store), id: String(delivery) }, query: {}, autenticatedUser: { group_user: "2", storeCode: String(store) } }, res, (e: unknown) => { error = e; });
            return { error, published };
        };

        it("a consulta do pedido cancela o vencido e publica o status no Firebase", async () => {
            const store = id();
            const delivery = await seed("pending", 60, store);
            const result = await get(store, delivery);
            assert.equal(result.error, undefined);
            assert.equal(await statusOf(delivery), "cancelled");
            assert.deepEqual(result.published, ["cancelled"]);
        });
    });

    describe("alterações de status", () => {
        const create = async (status: string, extra: object = {}) => {
            const [delivery, store] = [id(), id()];
            await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: store, status, paymentMethod: id(), products: [], ...extra });
            const change = (to: any) => repository().updateDeliveryOrder(String(store), String(delivery), { status: to });
            return { delivery, store, change, status: async () => (await DeliveryOrders.findById(delivery))!.status };
        };

        it("recusado é definitivo", async () => {
            const { change, status } = await create("denied");
            await assert.rejects(change("accepted"), message(/não permite alterações/));
            assert.equal(await status(), "denied");
        });

        it("o motivo da recusa fica gravado e só vale ao recusar", async () => {
            const { delivery, change, store } = await create("pending");
            await assert.rejects(repository().updateDeliveryOrder(String(store), String(delivery), { status: "accepted", denialReason: "Sem entregador" }), message(/só pode ser informado ao recusar/));
            const denied = await repository().updateDeliveryOrder(String(store), String(delivery), { status: "denied", denialReason: "Sem entregador" });
            assert.equal(denied.denialReason, "Sem entregador");
            assert.equal((await DeliveryOrders.findById(delivery))!.status, "denied");
            void change;
        });

        it("não volta uma etapa", async () => {
            const { change, status } = await create("onTheWay", { orderId: id() });
            await assert.rejects(change("preparation"), message(/não permitida/));
            assert.equal(await status(), "onTheWay");
        });
    });

    describe("cancelamento", () => {
        const controller = () => container.resolve(OrdersController);
        const run = async (store: object, delivery: object, admin = id()) => {
            const published: any[] = [];
            const removed: any[] = [];
            const cloud = {
                addDeliveryOrder: async (_: string, d: any) => { published.push(d.status); },
                removePreparationOrder: async (o: any) => { removed.push(String(o._id)); },
            };
            const ctrl = controller() as any;
            ctrl.cloudService = cloud;
            const req: any = { params: { storeCode: String(store), id: String(delivery) }, autenticatedUser: { id: String(admin) } };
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

            const admin = id();
            await CashRegister.collection.insertOne({ _id: id(), created_by: admin, storeCode: store, status: "open" });
            const result = await run(store, delivery, admin);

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
