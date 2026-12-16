import "./setup";
import { afterEach, it, mock } from "node:test";
import assert from "node:assert/strict";
import { Orders } from "../src/models/Orders";
import { Products } from "../src/models/products/Products";
import { Users } from "../src/models/Users";
import { PeriodQuery } from "../src/utils/PeriodQuery";
import { salesByProducts, salesBySellers } from "../src/domain/handlers/reports/salesReports";

const STORE = "aaaaaaaaaaaaaaaaaaaaaaaa";
const PIZZA = "111111111111111111111111";
const WATER = "222222222222222222222222";
const REMOVED = "333333333333333333333333";
const ANA = "444444444444444444444444";
const BIA = "555555555555555555555555";
const period = new PeriodQuery("2026-03-01T00:00:00-03:00", "2026-03-31T23:59:59-03:00").build();

afterEach(() => mock.restoreAll());

/** Documentos de verdade (sem banco), para valerem os virtuais do pedido. */
const withOrders = (orders: object[]) => {
    const docs = orders.map((order) => new Orders({ storeCode: STORE, ...order }));
    const find = mock.method(Orders, "find", () => ({ select: () => ({ exec: async () => docs }) }));
    return { docs, find };
};

const item = (productId: string, quantity: number, unitPrice: number, extra = {}) =>
    ({ productId, quantity, unitPrice, productName: `pedido ${productId[0]}`, ...extra });

it("por produto: soma uma vez só, do maior para o menor, e inclui o que saiu do cadastro", async () => {
    const { find } = withOrders([
        { products: [item(WATER, 2, 5), item(PIZZA, 1, 40, { addOnes: [{ name: "Borda", addOneName: "Borda", quantity: 1, price: 10 }] })] },
        { products: [item(PIZZA, 2, 40), item(REMOVED, 1, 20), item(WATER, 1, 5)] },
    ]);
    mock.method(Products, "find", async () => [{ _id: PIZZA, produto: "Pizza" }, { _id: WATER, produto: "Água" }]);

    assert.deepEqual(await salesByProducts(STORE, period), {
        totalSale: 165,
        details: [
            { product: "Pizza", quantity: 3, total: 130 },
            { product: "pedido 3", quantity: 1, total: 20 },
            { product: "Água", quantity: 3, total: 15 },
        ],
    });
    assert.equal(find.mock.callCount(), 1);
    const [filter] = find.mock.calls[0].arguments as any[];
    assert.deepEqual(filter, { storeCode: STORE, createdAt: period, status: { $ne: "cancelled" } });
});

it("por produto: com desconto e taxa de serviço, o total é o do pedido", async () => {
    const { docs } = withOrders([{ discount: 0.1, products: [item(PIZZA, 1, 100, { tipValue: 0.1 })] }]);
    mock.method(Products, "find", async () => []);

    const report = await salesByProducts(STORE, period);
    assert.equal(report.totalSale, 100);
    assert.equal(report.totalSale, docs[0].subTotal);
});

it("por produto: a categoria filtra pelo cadastro, sem exigir produto ativo", async () => {
    withOrders([{ products: [item(PIZZA, 1, 40), item(WATER, 1, 5)] }]);
    const find = mock.method(Products, "find", async () => [{ _id: WATER, produto: "Água" }]);

    const report = await salesByProducts(STORE, period, BIA);
    assert.deepEqual(report.details.map((line) => line.product), ["Água"]);
    assert.equal(report.totalSale, 5);
    assert.deepEqual((find.mock.calls[0].arguments as any[])[0], { storeCode: STORE, category: BIA });
});

it("por vendedor: todos os que venderam, inclusive excluído e pedido sem vendedor", async () => {
    withOrders([
        { createdBy: ANA, products: [item(PIZZA, 1, 40)] },
        { createdBy: BIA, products: [item(PIZZA, 2, 40)], deliveryTax: 5 },
        { createdBy: ANA, products: [item(WATER, 1, 5)] },
        { products: [item(WATER, 2, 5)] },
    ]);
    mock.method(Users, "find", async () => [{ _id: ANA, username: "Ana" }, { _id: BIA, username: "Bia", deleted: true }]);

    assert.deepEqual(await salesBySellers(STORE, period), [
        { _id: BIA, name: "Bia", deleted: true, orders: 1, total: 85 },
        { _id: ANA, name: "Ana", deleted: false, orders: 2, total: 45 },
        { _id: null, name: undefined, deleted: false, orders: 1, total: 10 },
    ]);
});

it("sem pedidos, os dois relatórios vêm vazios", async () => {
    withOrders([]);
    mock.method(Products, "find", async () => []);
    mock.method(Users, "find", async () => []);
    assert.deepEqual(await salesByProducts(STORE, period), { totalSale: 0, details: [] });
    assert.deepEqual(await salesBySellers(STORE, period), []);
});
