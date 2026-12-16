import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { container } from "tsyringe";
import IOrderRepository from "../src/domain/interfaces/IOrderRepository";
import { refundPayments } from "../src/domain/handlers/payments/refundPayments";
import { inTransaction } from "../src/utils/transaction";
import { CashRegister } from "../src/models/CashRegister";
import { Orders } from "../src/models/Orders";
import { Payments } from "../src/models/Payments";
import { PaymentMethods } from "../src/models/PaymentMethods";
import ReportHandler from "../src/domain/handlers/reports/reportsHandler";

/**
 * Usa um MongoDB real, pois o que se testa são as transações.
 * Rode com MONGO_TEST_URL apontando para um replica set descartável.
 */
const url = process.env.MONGO_TEST_URL;
const id = () => new mongoose.Types.ObjectId();

describe("estorno e cancelamento (MongoDB)", { skip: url ? false : "defina MONGO_TEST_URL para executar" }, () => {
    const user = id();
    let order: any, cash: any, openCash: any;

    const payment = (total: number, extra: object = {}) => ({ storeCode: id(), cashRegisterId: cash, method: id(), orderId: order, total, ...extra });
    const all = () => Payments.find({ orderId: order }).sort({ total: -1 }).lean() as Promise<any[]>;
    const sum = async () => (await all()).reduce((total, p) => total + p.total, 0);
    const refund = (filter: object) => inTransaction((session) => refundPayments(filter, String(user), session));

    before(async () => {
        await mongoose.connect(url!, { dbName: "refund_test" });
        await Promise.all([Payments.init(), Orders.init(), CashRegister.init()]);
    });

    after(async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    beforeEach(async () => {
        mock.restoreAll();
        await Promise.all([Payments.deleteMany({}), Orders.deleteMany({}), CashRegister.deleteMany({})]);
        order = id();
        // O pagamento entrou num caixa; quem estorna tem outro, aberto
        cash = id();
        openCash = (await CashRegister.create({ storeCode: id(), created_by: user }))._id;
    });

    it("mantém o original e cria o lançamento negativo", async () => {
        const original: any = await Payments.create(payment(50, { createdAt: new Date("2020-01-01") }));
        assert.equal(await refund({ _id: original._id }), 1);
        const [kept, reverse] = await all();
        assert.equal(String(kept._id), String(original._id));
        assert.equal(kept.refunded, true);
        assert.equal(reverse.total, -50);
        assert.equal(reverse.refunded, true);
        assert.equal(String(kept.cashRegisterId), String(cash));
        assert.equal(String(reverse.cashRegisterId), String(openCash));
        assert.equal(String(reverse.userUpdated), String(user));
        assert.ok(reverse.createdAt > kept.createdAt);
    });

    it("relatório por forma de pagamento: cada recebimento com data, do mais recente para o mais antigo", async () => {
        const storeCode = id(), method = id();
        await PaymentMethods.collection.insertOne({ _id: method, storeCode, description: "Pix" } as any);
        await Payments.create([
            payment(10, { storeCode, method, createdAt: new Date("2026-03-10T10:00:00Z") }),
            payment(20, { storeCode, method, createdAt: new Date("2026-03-11T10:00:00Z") }),
            payment(99, { storeCode, method, createdAt: new Date("2026-04-01T10:00:00Z") }),
        ]);
        const [report] = await new ReportHandler().getPaymentsByMethods({
            storeCode: String(storeCode), from: "2026-03-01T00:00:00-03:00", to: "2026-03-31T23:59:59-03:00",
        });
        assert.equal(report.total, 30);
        assert.deepEqual(report.payments.map((p) => [p.total, p.createdAt!.toISOString()]), [
            [20, "2026-03-11T10:00:00.000Z"], [10, "2026-03-10T10:00:00.000Z"],
        ]);
    });

    it("estornos simultâneos não duplicam o lançamento", async () => {
        const created = await Payments.create([payment(10), payment(20)]);
        const filter = { _id: { $in: created.map((p: any) => p._id) } };
        const counts = await Promise.all([refund(filter), refund(filter), refund(filter)]);
        assert.equal(counts.reduce((a, b) => a + b, 0), 2);
        assert.equal((await all()).length, 4);
        assert.equal(await sum(), 0);
    });

    const cancel = () => container.resolve<IOrderRepository>("IOrderRepository").delete(String(order), String(user));
    const createOrder = () => Orders.collection.insertOne({ _id: order, status: "pending", storeCode: id(), products: [] });

    it("cancelar o pedido estorna todos os pagamentos dele, uma única vez", async () => {
        await createOrder();
        await Payments.create([payment(30), payment(15)]);
        await cancel();
        await cancel();
        assert.equal((await Orders.findById(order))!.status, "cancelled");
        assert.equal((await all()).length, 4);
        assert.equal(await sum(), 0);
    });

    it("sem caixa aberto, não estorna nem cancela pedido pago; pedido sem pagamento é cancelado", async () => {
        await CashRegister.updateMany({}, { status: "closed" });
        await createOrder();
        const original = await Payments.create(payment(30));
        const refused = (e: any) => e?.response?.status === 400 && /Abra o seu caixa/.test(e.response.message);
        await assert.rejects(refund({ _id: original._id }), refused);
        await assert.rejects(cancel(), refused);
        assert.equal((await Orders.findById(order))!.status, "pending");
        assert.deepEqual((await all()).map((p) => [p.total, p.refunded]), [[30, false]]);

        await Payments.deleteMany({});
        await cancel();
        assert.equal((await Orders.findById(order))!.status, "cancelled");
    });

    it("se o estorno falhar, o pedido não é cancelado", async () => {
        await createOrder();
        await Payments.create(payment(30));
        mock.method(Payments, "create", async () => { throw new Error("falha simulada"); });
        await assert.rejects(cancel(), /falha simulada/);
        mock.restoreAll();
        assert.equal((await Orders.findById(order))!.status, "pending");
        const payments = await all();
        assert.equal(payments.length, 1);
        assert.equal(payments[0].refunded, false);
    });

});
