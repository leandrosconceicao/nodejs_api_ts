import "./setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { Accounts } from "../src/models/Accounts";
import { CashRegister } from "../src/models/CashRegister";
import { CashRegisterMovements } from "../src/models/CashRegisterMovement";
import { Orders } from "../src/models/Orders";
import { DeliveryOrders } from "../src/models/orders/delivery_orders";
import { Payments } from "../src/models/Payments";

const url = process.env.MONGO_TEST_URL;
const id = new mongoose.Types.ObjectId();
const period = { $gte: new Date("2026-01-01"), $lte: new Date("2026-02-01") };

// Os filtros que as rotas realmente usam
const queries: Array<[string, mongoose.Model<any>, object]> = [
    ["pedidos da loja no período", Orders, { storeCode: id, createdAt: period }],
    ["pedidos da conta", Orders, { accountId: id, status: { $ne: "cancelled" } }],
    ["pagamentos da loja no período", Payments, { storeCode: id, createdAt: period }],
    ["pagamentos da conta", Payments, { accountId: id }],
    ["pagamentos do caixa", Payments, { cashRegisterId: id }],
    ["pagamentos do pedido (estorno)", Payments, { orderId: id, refunded: { $ne: true } }],
    ["contas abertas da loja", Accounts, { storeCode: id, status: "open", deleted_id: { $eq: null } }],
    ["caixas da loja", CashRegister, { storeCode: id, openAt: period }],
    ["movimentos do caixa", CashRegisterMovements, { cashRegisterId: id }],
    ["delivery da loja no período", DeliveryOrders, { storeCode: id, createdAt: period }],
    ["delivery de um pedido", DeliveryOrders, { orderId: id }],
];

describe("índices (MongoDB)", { skip: url ? false : "defina MONGO_TEST_URL para executar" }, () => {
    before(async () => {
        await mongoose.connect(url!, { dbName: "index_test" });
        for (const [, model] of queries)
            await model.init();
    });

    after(async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    for (const [name, model, filter] of queries) {
        it(`${name} usa índice`, async () => {
            const plan: any = await model.find(filter).explain("queryPlanner");
            const winning = JSON.stringify(plan.queryPlanner.winningPlan);
            assert.match(winning, /IXSCAN/);
        });
    }
});
