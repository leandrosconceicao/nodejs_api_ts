import "./setup";
import { before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { applyCatalogPrices, assertStorePaymentMethod } from "../src/domain/handlers/orders/orderPricing";
import { Establishments } from "../src/models/Establishments";
import { orderProductValidation, OrderType } from "../src/models/Orders";
import { PaymentMethods } from "../src/models/PaymentMethods";
import { AddOnes } from "../src/models/products/AddOnes";
import { Products } from "../src/models/products/Products";

const STORE = "aaaaaaaaaaaaaaaaaaaaaaaa";
const PRODUCT = "dddddddddddddddddddddddd";

const catalog = [{ _id: PRODUCT, storeCode: STORE, preco: 40, addOnes: [{ _id: "bordas" }] }];
const groups = [
    { _id: "bordas", storeCode: STORE, name: "Bordas", items: [{ name: "Catupiry", price: 8 }] },
    { _id: "molhos", storeCode: STORE, name: "Molhos", items: [{ name: "Alho", price: 2 }] },
];

const item = (extra: object = {}) => ({ productId: PRODUCT, productName: "Pizza", quantity: 1, unitPrice: 0.01, observations: "", ...extra });
const addOne = (addOneName: string, name: string) => ({ addOneName, name, quantity: 1, price: 0 });

before(() => {
    mock.method(Establishments, "findById", async () => ({ tipValue: 0.1 }));
    mock.method(Products, "find", async (filter: any) =>
        catalog.filter((p) => filter._id.$in.includes(p._id) && p.storeCode === filter.storeCode));
    mock.method(AddOnes, "find", async (filter: any) => groups.filter((g) => filter._id.$in.includes(g._id)));
    mock.method(PaymentMethods, "exists", async (filter: any) => filter.storeCode === STORE ? { _id: filter._id } : null);
});

describe("preço calculado no servidor", () => {
    it("substitui preço, adicionais e taxa pelos do cadastro", async () => {
        const items = [
            item({ hasTipValue: true, tipValue: 0, addOnes: [addOne("Bordas", "Catupiry")] }),
            item({ tipValue: 0.99 }),
            item({ tipValue: 0.99, hasTipValue: false }),
            item(),
        ];
        await applyCatalogPrices(STORE, items, OrderType.account);
        assert.deepEqual(items.map((i) => i.unitPrice), [40, 40, 40, 40]);
        assert.deepEqual(items.map((i: any) => i.tipValue), [0.1, 0.1, 0, 0]);
        assert.equal((items[0] as any).addOnes[0].price, 8);
    });

    it("não aplica taxa de serviço fora de pedido de conta", async () => {
        for (const orderType of [OrderType.frontdesk, OrderType.withdraw, OrderType.delivery]) {
            const items = [item({ hasTipValue: true, tipValue: 0.99 }), item({ tipValue: 0.1 })];
            await applyCatalogPrices(STORE, items, orderType);
            assert.deepEqual(items.map((i: any) => i.tipValue), [0, 0], orderType);
        }
    });

    it("recusa produto de outra loja e adicional não vinculado", async () => {
        await assert.rejects(applyCatalogPrices("bbbbbbbbbbbbbbbbbbbbbbbb", [item()], OrderType.account));
        await assert.rejects(applyCatalogPrices(STORE, [item({ productId: "eeeeeeeeeeeeeeeeeeeeeeee" })], OrderType.account));
        await assert.rejects(applyCatalogPrices(STORE, [item({ addOnes: [addOne("Molhos", "Alho")] })], OrderType.account));
        await assert.rejects(applyCatalogPrices(STORE, [item({ addOnes: [addOne("Bordas", "Cheddar")] })], OrderType.account));
    });

    it("recusa quantidade negativa ou zero", () => {
        for (const quantity of [-1, 0])
            assert.equal(orderProductValidation.safeParse(item({ quantity })).success, false);
        assert.equal(orderProductValidation.safeParse(item({ quantity: 0.35 })).success, true);
    });

    it("recusa forma de pagamento de outra loja", async () => {
        await assertStorePaymentMethod(STORE, PRODUCT);
        await assertStorePaymentMethod(STORE, undefined);
        await assert.rejects(assertStorePaymentMethod("bbbbbbbbbbbbbbbbbbbbbbbb", PRODUCT));
    });
});
