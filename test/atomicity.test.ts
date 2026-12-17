import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { ZodError } from "zod";
import { container } from "tsyringe";
import FrontDeskHandler from "../src/domain/handlers/orders/frontDeskHandler";
import IOrderRepository from "../src/domain/interfaces/IOrderRepository";
import { CashRegisterController } from "../src/controllers/payments/cashRegisterController";
import SpoolHandler from "../src/domain/handlers/spoolHandler";
import { CashRegister } from "../src/models/CashRegister";
import { CashRegisterMovements } from "../src/models/CashRegisterMovement";
import { CashRegisterCompare } from "../src/models/CashRegisterCompare";
import Counters, { nextOrderNumber } from "../src/models/Counters";
import { Orders } from "../src/models/Orders";
import { DeliveryOrders } from "../src/models/orders/delivery_orders";
import { PaymentMethods } from "../src/models/PaymentMethods";
import { Payments } from "../src/models/Payments";
import { businessDay } from "../src/utils/businessDay";

describe("dia operacional", () => {
    it("vira às 4h no horário de Brasília", () => {
        assert.equal(businessDay(new Date("2026-03-10T03:59:00-03:00")), "2026-03-09");
        assert.equal(businessDay(new Date("2026-03-10T04:00:00-03:00")), "2026-03-10");
        assert.equal(businessDay(new Date("2026-03-10T23:30:00-03:00")), "2026-03-10");
        assert.equal(businessDay(new Date("2026-01-01T02:00:00-03:00")), "2025-12-31");
    });
});

const url = process.env.MONGO_TEST_URL;
const id = () => new mongoose.Types.ObjectId();
const models = [CashRegisterMovements, PaymentMethods, Counters, Orders, Payments, CashRegister, CashRegisterCompare, DeliveryOrders];

describe("atomicidade (MongoDB)", { skip: url ? false : "defina MONGO_TEST_URL para executar" }, () => {
    before(async () => {
        await mongoose.connect(url!, { dbName: "atomicity_test" });
        for (const model of models) {
            await model.init();
        }
    });

    after(async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    beforeEach(async () => {
        mock.restoreAll();
        for (const model of models)
            await (model as mongoose.Model<any>).deleteMany({});
    });

    const order = (storeCode: object, extra: object = {}) => ({
        storeCode, createdBy: String(id()), paymentMethod: String(id()), orderType: "frontDesk",
        products: [{ productId: id(), quantity: 2, unitPrice: 10 }], ...extra,
    }) as any;

    it("pedidos simultâneos recebem números diferentes, por loja", async () => {
        const [a, b] = [id(), id()];
        const numbers = await Promise.all(Array.from({ length: 25 }, () => nextOrderNumber(a)));
        assert.deepEqual(numbers.sort((x, y) => x - y), Array.from({ length: 25 }, (_, i) => i + 1));
        assert.equal(await nextOrderNumber(b), 1);
        assert.equal(await Counters.countDocuments({ storeCode: a }), 1);
    });

    it("o pedido é gravado já com o número", async () => {
        const store = id();
        const first = await new Orders(order(store)).save();
        const second = await new Orders(order(store)).save();
        assert.deepEqual([first.pedidosId, second.pedidosId], [1, 2]);
        await second.save();
        assert.equal(second.pedidosId, 2);
    });

    const frontDesk = async () => {
        const data = order(id());
        await CashRegister.create({ storeCode: data.storeCode, created_by: data.createdBy });
        mock.method(PaymentMethods, "findById", async () => ({}));
        return new FrontDeskHandler(data);
    };

    it("pedido de balcão grava o pagamento junto", async () => {
        const created = await (await frontDesk()).create();
        const payment = await Payments.findOne({ orderId: created._id });
        assert.equal(payment!.total, 20);
    });

    it("se o pagamento falhar, o pedido de balcão não é criado", async () => {
        const handler = await frontDesk();
        mock.method(Payments.prototype, "save", async () => { throw new Error("falha simulada"); });
        await assert.rejects(handler.create(), /falha simulada/);
        assert.equal(await Orders.countDocuments(), 0);
    });

    const controller = new CashRegisterController();
    const run = async (method: "onNewData" | "onDeleteData", req: object) => {
        let status = 0, error: any;
        const res: any = { status: (code: number) => { status = code; return res; }, json: () => {} };
        await controller[method](req as any, res, (e: unknown) => { error = e; });
        return error?.response?.status ?? (error ? 500 : status);
    };

    it("aberturas simultâneas criam um único caixa por usuário", async () => {
        const req = { autenticatedUser: { id: String(id()) }, body: { storeCode: String(id()) } };
        const statuses = await Promise.all([1, 2, 3, 4].map(() => run("onNewData", { ...req, body: { ...req.body } })));
        assert.deepEqual(statuses.sort(), [201, 400, 400, 400]);
        assert.equal(await CashRegister.countDocuments({ status: "open" }), 1);
    });

    const withdraw = async (cashId: unknown, value: number, type = "withdraw") => {
        let error: any, body: any;
        const res: any = { status: () => res, json: (b: unknown) => { body = b; } };
        await controller.onUpdateData(
            { params: { id: String(cashId) }, body: { value, description: "teste", type } } as any,
            res, (e: unknown) => { error = e; });
        // Como no errorCatcher: falha de validação responde 406
        if (error instanceof ZodError) return 406;
        return error?.response?.status ?? (error ? 500 : 200);
    };

    it("sangria considera só o dinheiro e não ultrapassa o saldo", async () => {
        const store = id();
        const cash = await CashRegister.create({ storeCode: store, created_by: id(), openValue: 50 });
        const money = await PaymentMethods.create({ created_by: id(), storeCode: store, description: "Dinheiro", isCash: true });
        const pix = await PaymentMethods.create({ created_by: id(), storeCode: store, description: "PIX" });
        await Payments.create([
            { storeCode: store, cashRegisterId: cash._id, method: money._id, total: 30 },
            { storeCode: store, cashRegisterId: cash._id, method: pix._id, total: 500 },
        ]);
        assert.equal(await withdraw(cash._id, 81), 400);
        assert.equal(await withdraw(cash._id, 0), 406);
        assert.equal(await withdraw(cash._id, -5), 406);
        assert.equal(await withdraw(cash._id, 80), 200);
        assert.equal(await withdraw(cash._id, 1), 400);
        assert.equal(await withdraw(cash._id, 10, "supply"), 200);
        assert.equal(await withdraw(cash._id, 10), 200);
    });

    it("o saldo é somado em centavos: 0,70 + 0,10 permite sacar 0,80", async () => {
        const cash = await CashRegister.create({ storeCode: id(), created_by: id(), openValue: 0.7 });
        assert.equal(await withdraw(cash._id, 0.1, "supply"), 200);
        assert.equal(await withdraw(cash._id, 0.81), 400);
        assert.equal(await withdraw(cash._id, 0.8), 200);
    });

    it("a recusa da sangria informa o saldo em reais", async () => {
        const cash = await CashRegister.create({ storeCode: id(), created_by: id(), openValue: 1234.5 });
        let message = "";
        const res: any = { status: () => res, json: () => {} };
        await controller.onUpdateData({ params: { id: String(cash._id) }, body: { value: 2000, description: "teste", type: "withdraw" } } as any,
            res, (e: any) => { message = e?.response?.message ?? ""; });
        assert.match(message.replace(/\u00a0/g, " "), /\(R\$ 1\.234,50\)/);
    });

    it("sangrias simultâneas não ultrapassam o saldo", async () => {
        const cash = await CashRegister.create({ storeCode: id(), created_by: id(), openValue: 100 });
        const statuses = await Promise.all([1, 2, 3, 4].map(() => withdraw(cash._id, 60)));
        assert.equal(statuses.filter((s) => s === 200).length, 1);
    });

    const closing = async () => {
        const cash = await CashRegister.create({ storeCode: id(), created_by: id() });
        return { cash, req: { params: { id: String(cash._id) }, body: { cashId: String(cash._id), valuesByMethod: [] } } };
    };

    it("se o confronto falhar, o caixa continua aberto", async () => {
        const { cash, req } = await closing();
        mock.method(CashRegisterCompare.prototype, "save", async () => { throw new Error("falha simulada"); });
        assert.equal(await run("onDeleteData", req), 500);
        assert.equal((await CashRegister.findById(cash._id))!.status, "open");
        mock.restoreAll();
        assert.equal(await run("onDeleteData", req), 200);
        assert.equal(await CashRegisterCompare.countDocuments(), 1);
    });

    /** Caixa com abertura 100, dinheiro 300, Pix 500 e sangria 270: 130 na gaveta. */
    const countedCash = async (extra: object) => {
        const store = id();
        const cash = await CashRegister.create({ storeCode: store, created_by: id(), openValue: 100 });
        const money = await PaymentMethods.create({ created_by: id(), storeCode: store, description: "Dinheiro", isCash: true });
        const pix = await PaymentMethods.create({ created_by: id(), storeCode: store, description: "Pix" });
        await Payments.create([
            { storeCode: store, cashRegisterId: cash._id, method: money._id, total: 300 },
            { storeCode: store, cashRegisterId: cash._id, method: pix._id, total: 500 },
        ]);
        assert.equal(await withdraw(cash._id, 270), 200);
        const body = {
            cashId: String(cash._id), ...extra,
            valuesByMethod: [{ methodId: String(money._id), total: 120 }, { methodId: String(pix._id), total: 500 }],
        };
        assert.equal(await run("onDeleteData", { params: { id: String(cash._id) }, body }), 200);

        let detail: any;
        const res: any = { status: () => res, json: (value: unknown) => { detail = JSON.parse(JSON.stringify(value)); } };
        await controller.detail({ params: { id: String(cash._id) } } as any, res, (e) => { throw e; });
        const printed = await container.resolve(SpoolHandler).prepareCashRegisterData({ cashRegisterId: cash._id } as any);
        return {
            values: detail.dados.cashRegisterCompare[0].valuesByMethod,
            paper: Buffer.from(printed.buffer!, "base64").toString("latin1").replace(/\xa0/g, " "),
        };
    };

    it("o fechamento grava o esperado: saldo da gaveta no dinheiro e recebimentos nas outras formas", async () => {
        const { values, paper } = await countedCash({ cashCounted: true });
        assert.deepEqual(values.map((v: any) => [v.methodData.description, v.methodData.isCash ?? false, v.expected, v.total]), [
            ["Dinheiro", true, 130, 120],
            ["Pix", false, 500, 500],
        ]);
        assert.match(paper, /Dinheiro na gaveta[\s\S]*Esperado: \D*130,00[\s\S]*Informado: \D*120,00[\s\S]*Faltam: \D*10,00[\s\S]*Pix[\s\S]*Confere/);
    });

    it("fechamento de app anterior, que não conta a gaveta, não gera diferença", async () => {
        const { values, paper } = await countedCash({});
        assert.ok(values.every((v: any) => v.expected === undefined));
        assert.doesNotMatch(paper, /Esperado|Faltam|Sobram/);
        assert.match(paper, /Dinheiro: \D*120,00/);
    });

    const onTheWay = async (openCash = true) => {
        const [delivery, store, user] = [id(), id(), id()];
        if (openCash)
            await CashRegister.collection.insertOne({ _id: id(), created_by: user, storeCode: store, status: "open" });
        await DeliveryOrders.collection.insertOne({
            _id: delivery, storeCode: store, status: "onTheWay", orderId: id(), paymentMethod: id(), deliveryTax: 5,
            products: [{ productId: id(), quantity: 2, unitPrice: 10 }],
        });
        const repository = container.resolve<IOrderRepository>("IOrderRepository");
        const change = (status: any) => repository.updateDeliveryOrder(String(store), String(delivery), { status }, String(user));
        const status = async () => (await DeliveryOrders.findById(delivery))!.status;
        return { change, status, user, repository, store, delivery };
    };

    it("finalizações simultâneas do delivery geram um único pagamento", async () => {
        const { change, status } = await onTheWay();
        const results = await Promise.allSettled([change("finished"), change("finished"), change("finished")]);
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        const payments = await Payments.find();
        assert.equal(payments.length, 1);
        assert.equal(payments[0].total, 25);
        assert.equal(await status(), "finished");
        await assert.rejects(change("cancelled"));
    });

    it("o pagamento da finalização vai para o caixa aberto de quem finaliza", async () => {
        const { change, user } = await onTheWay();
        await change("finished");
        const cash = await CashRegister.findOne({ created_by: user });
        const payment = (await Payments.findOne())!;
        assert.equal(String(payment.cashRegisterId), String(cash!._id));
        assert.equal(String(payment.userCreate), String(user));
    });

    it("ao finalizar, o pedido real sai da fila de produção; pedido cancelado continua cancelado", async () => {
        const { change, delivery } = await onTheWay();
        const orderId = (await DeliveryOrders.findById(delivery))!.orderId;
        await Orders.collection.insertOne({ _id: orderId, status: "pending", storeCode: id(), products: [{ productId: id(), quantity: 1, unitPrice: 1 }] });
        await change("finished");
        const done = (await Orders.findById(orderId))!;
        assert.equal(done.status, "finished");
        assert.ok(done.products.every((p: any) => p.setupIsFinished));

        const other = await onTheWay();
        const cancelledId = (await DeliveryOrders.findById(other.delivery))!.orderId;
        await Orders.collection.insertOne({ _id: cancelledId, status: "cancelled", storeCode: id(), products: [] });
        await other.change("finished");
        assert.equal((await Orders.findById(cancelledId))!.status, "cancelled");
    });

    it("sem caixa aberto o delivery não é finalizado", async () => {
        const { change, status } = await onTheWay(false);
        await assert.rejects(change("finished"), (e: any) => e?.response?.status === 403);
        assert.equal(await status(), "onTheWay");
        assert.equal(await Payments.countDocuments(), 0);
    });

    it("sem usuário identificado o delivery não é finalizado", async () => {
        const { repository, store, delivery, status } = await onTheWay();
        await assert.rejects(repository.updateDeliveryOrder(String(store), String(delivery), { status: "finished" }));
        assert.equal(await status(), "onTheWay");
    });

    it("se o pagamento falhar, o delivery não é finalizado", async () => {
        const { change, status } = await onTheWay();
        mock.method(Payments.prototype, "save", async () => { throw new Error("falha simulada"); });
        await assert.rejects(change("finished"), /falha simulada/);
        assert.equal(await status(), "onTheWay");
    });

    it("aceites simultâneos do delivery criam um único pedido", async () => {
        const repository = container.resolve<IOrderRepository>("IOrderRepository") as any;
        const store = id();
        const delivery = id();
        await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: store, status: "accepted", products: [] });
        // as validações da loja e do cardápio são testadas em outros arquivos
        Object.assign(repository, {
            establishmentRepository: { checkOpening: async () => {}, validateDiscount: async () => {} },
            productRepository: { validateProducts: async () => {} },
        });
        const accept = () => repository.acceptDeliveryOrder(String(delivery), order(store, { orderType: "delivery" }));
        const results = await Promise.allSettled([accept(), accept(), accept()]);
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        assert.equal(await Orders.countDocuments(), 1);
        const linked = await DeliveryOrders.findById(delivery);
        assert.equal(String(linked!.orderId), String((await Orders.findOne())!._id));
        assert.equal(linked!.status, "accepted");
    });

    it("se o pedido não puder ser criado, o delivery continua pendente e aceita nova tentativa", async () => {
        const repository = container.resolve<IOrderRepository>("IOrderRepository") as any;
        const [store, delivery] = [id(), id()];
        await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: store, status: "pending", products: [] });
        let unavailable = true;
        Object.assign(repository, {
            establishmentRepository: { checkOpening: async () => {}, validateDiscount: async () => {} },
            productRepository: { validateProducts: async () => { if (unavailable) throw new Error("produto indisponível"); } },
        });
        const accept = async () => {
            const checked = await repository.updateDeliveryOrder(String(store), String(delivery), { status: "accepted" });
            assert.equal(checked.status, "accepted");
            assert.equal((await DeliveryOrders.findById(delivery))!.status, "pending");
            return repository.acceptDeliveryOrder(String(delivery), order(store, { orderType: "delivery" }));
        };

        await assert.rejects(accept(), /indisponível/);
        assert.equal((await DeliveryOrders.findById(delivery))!.status, "pending");
        assert.equal(await Orders.countDocuments(), 0);

        unavailable = false;
        const created = await accept();
        const accepted = await DeliveryOrders.findById(delivery);
        assert.deepEqual([accepted!.status, String(accepted!.orderId)], ["accepted", String(created._id)]);
    });

    it("delivery cancelado durante o aceite não gera pedido", async () => {
        const repository = container.resolve<IOrderRepository>("IOrderRepository") as any;
        const [store, delivery] = [id(), id()];
        await DeliveryOrders.collection.insertOne({ _id: delivery, storeCode: store, status: "cancelled", products: [] });
        Object.assign(repository, {
            establishmentRepository: { checkOpening: async () => {}, validateDiscount: async () => {} },
            productRepository: { validateProducts: async () => {} },
        });
        await assert.rejects(repository.acceptDeliveryOrder(String(delivery), order(store, { orderType: "delivery" })));
        assert.equal(await Orders.countDocuments(), 0);
        assert.equal((await DeliveryOrders.findById(delivery))!.status, "cancelled");
    });
});
