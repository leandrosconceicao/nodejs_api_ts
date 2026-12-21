import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import express from "express";
import router from "../src/routes/index";
import errorCatcher from "../src/middlewares/errorCatcher";
import { Users } from "../src/models/Users";
import { Accounts } from "../src/models/Accounts";
import { Category } from "../src/models/Categories";
import { AddOnes } from "../src/models/products/AddOnes";
import { Products } from "../src/models/products/Products";
import Printers from "../src/models/Printers";
import { CashRegister } from "../src/models/CashRegister";
import { PaymentMethods } from "../src/models/PaymentMethods";
import { Payments } from "../src/models/Payments";
import { Orders } from "../src/models/Orders";
import { DeliveryOrders } from "../src/models/orders/delivery_orders";
import { Establishments } from "../src/models/Establishments";
import { ownRecords, sameStore } from "../src/middlewares/storeAccess";
import TokenGenerator from "../src/utils/tokenGenerator";

const STORE_A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const STORE_B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const OWN = "dddddddddddddddddddddddd";
const FOREIGN = "eeeeeeeeeeeeeeeeeeeeeeee";
const UUID = "3f2b8c1e-9a4d-4c6b-8e21-5d7f0a9b1c23";

const makeUser = (id: string, group_user: "1" | "2" | "99", storeCode: string) =>
    ({ id, _id: id, group_user, storeCode, isActive: true, username: id, email: `${id}@teste` });

const users = {
    admin: makeUser("111111111111111111111111", "1", STORE_A),
    operator: makeUser("222222222222222222222222", "2", STORE_A),
    superUser: makeUser("333333333333333333333333", "99", STORE_A),
    foreigner: makeUser(FOREIGN, "2", STORE_B),
};

let server: Server;
let url: string;
let filters: any[] = [];

const call = async (method: string, path: string, as: keyof typeof users, body?: object) =>
    (await fetch(url + path, {
        method,
        headers: { "content-type": "application/json", authorization: TokenGenerator.generate(users[as] as any) },
        body: body ? JSON.stringify(body) : undefined,
    })).status;

/** Somente OWN (e os usuários da loja A) pertencem à loja A. */
const countOwn = async (filter: any) => filter.storeCode !== STORE_A ? 0 : filter._id.$in.filter((id: string) =>
    id === OWN || Object.values(users).some((u) => u.id === id && u.storeCode === STORE_A)).length;

const emptyPage = { sort: () => ({ skip: () => ({ limit: async () => [] }) }) };
const listQuery = (filter: any) => {
    filters.push(filter);
    return { select: () => ({ find: () => emptyPage }) };
};

before(() => {
    mock.method(Users, "findById", (id: string) => {
        const user = Object.values(users).find((u) => u.id === id) ?? null;
        return { select: async () => user, populate: async () => user };
    });
    for (const model of [Users, Accounts, Category, AddOnes, Products, Printers, CashRegister, PaymentMethods, Payments, Orders, DeliveryOrders])
        mock.method(model as any, "countDocuments", countOwn);
    mock.method(Users, "find", listQuery);
    mock.method(Establishments, "find", listQuery);

    const app = express();
    app.use(express.json());
    router(app);
    app.use(errorCatcher);
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => { server.close(); });
beforeEach(() => { filters = []; });

type Case = [method: string, path: string, body?: object];

/** storeCode de outra loja: 403 */
const foreignStore: Case[] = [
    ["GET", `/establishments?storeCode=${STORE_B}`],
    ["PUT", `/establishments/${STORE_B}`, { pixKey: "x" }],
    ["POST", `/establishments/delivery_district/${STORE_B}`, {}],
    ["GET", `/establishments/delivery_district/${STORE_B}`],
    ["PATCH", `/establishments/delivery_district/${STORE_B}/${OWN}`, {}],
    ["DELETE", `/establishments/delivery_district/${STORE_B}/${OWN}`],
    ["GET", `/users?storeCode=${STORE_B}`],
    ["GET", `/accounts?storeCode=${STORE_B}`],
    ["GET", "/accounts"],
    ["POST", "/accounts", { storeCode: STORE_B }],
    ["PATCH", `/accounts/manage_account_tip/${STORE_B}/${OWN}`, {}],
    ["PUT", `/accounts/${OWN}`, { storeCode: STORE_B }],
    ["GET", `/categories?storeCode=${STORE_B}`],
    ["POST", "/categories", { storeCode: STORE_B }],
    ["PATCH", `/categories/${STORE_B}`, []],
    ["GET", `/products/add_ones?storeCode=${STORE_B}`],
    ["POST", "/products/add_ones", { storeCode: STORE_B }],
    ["POST", "/products", { storeCode: STORE_B }],
    ["PUT", `/products/${OWN}`, { storeCode: STORE_B }],
    ["DELETE", `/products/${STORE_B}/${OWN}`],
    ["POST", `/products/images/${STORE_B}/${OWN}`],
    ["DELETE", `/products/images/${STORE_B}/${OWN}`],
    ["PATCH", `/products/images/${STORE_B}/${OWN}`],
    ["GET", `/printers/${STORE_B}/search`],
    ["POST", "/printers", { storeCode: STORE_B }],
    ["GET", `/printer_spool/${STORE_B}`],
    ["POST", "/printer_spool", { storeCode: STORE_B }],
    ["DELETE", `/printer_spool/${STORE_B}/${OWN}`],
    ["POST", "/payments/cash_register", { storeCode: STORE_B }],
    ["GET", `/payments/cash_register?storeCode=${STORE_B}`],
    ["POST", "/payments/payment_methods", { storeCode: STORE_B }],
    ["GET", `/payments?storeCode=${STORE_B}`],
    ["GET", `/payments/${STORE_B}/${OWN}`],
    ["POST", "/payments", { storeCode: STORE_B }],
    ["GET", `/reports/quantify_sales?storeCode=${STORE_B}`],
    ["GET", `/reports/quantify_sales_by_product?storeCode=${STORE_B}`],
    ["GET", `/reports/paymentsByMethods?storeCode=${STORE_B}`],
    ["GET", `/reports/sales_by_products?storeCode=${STORE_B}`],
    ["GET", `/reports/sales_by_sellers?storeCode=${STORE_B}`],
    ["GET", `/reports/establishment_analytic/${STORE_B}`],
    ["GET", `/orders?storeCode=${STORE_B}`],
    ["GET", `/orders/delivery_orders/${STORE_B}`],
    ["POST", "/orders", { storeCode: STORE_B, orderType: "frontDesk" }],
    ["DELETE", `/orders/delivery_orders/${STORE_B}/${OWN}`],
    ["PATCH", `/orders/delivery_orders/${STORE_B}/${OWN}`, {}],
];

/** registro de outra loja: 404 */
const foreignRecord: Case[] = [
    ["GET", `/users/${FOREIGN}`],
    ["GET", `/accounts/${FOREIGN}`],
    ["GET", `/accounts/v2/${FOREIGN}`],
    ["POST", "/accounts", { storeCode: STORE_A, created_by: FOREIGN }],
    ["PATCH", `/accounts/manage_account_tip/${STORE_A}/${FOREIGN}`, {}],
    ["PUT", `/accounts/manage_status/${FOREIGN}`, {}],
    ["PUT", `/accounts/${FOREIGN}`, {}],
    ["DELETE", `/accounts/${FOREIGN}`],
    ["GET", `/categories/${FOREIGN}`],
    ["PUT", `/categories/${FOREIGN}`, {}],
    ["DELETE", `/categories/${FOREIGN}`],
    ["PUT", `/products/add_ones/${FOREIGN}`, {}],
    ["PATCH", `/products/add_ones/${FOREIGN}`, {}],
    ["DELETE", `/products/add_ones/${FOREIGN}`],
    ["POST", "/products", { storeCode: STORE_A, category: FOREIGN }],
    ["PUT", `/products/${FOREIGN}`, {}],
    ["PUT", `/products/${OWN}`, { category: FOREIGN }],
    ["PATCH", "/products/batch", [{ id: OWN }, { id: FOREIGN }]],
    ["PATCH", "/products/batch", [{ id: OWN, category: FOREIGN }]],
    ["GET", `/printers/${FOREIGN}`],
    ["DELETE", `/printers/${FOREIGN}`],
    ["POST", "/printer_spool", { storeCode: STORE_A, orderId: FOREIGN }],
    ["POST", "/printer_spool", { storeCode: STORE_A, accountId: FOREIGN }],
    ["POST", "/printer_spool", { storeCode: STORE_A, cashRegisterId: FOREIGN }],
    ["POST", "/printer_spool", { storeCode: STORE_A, deliveryId: FOREIGN }],
    ["GET", `/payments/cash_register/${FOREIGN}`],
    ["GET", `/payments/cash_register/detail/${FOREIGN}`],
    ["PATCH", `/payments/cash_register/${FOREIGN}`, {}],
    ["DELETE", `/payments/cash_register/${FOREIGN}`, {}],
    ["DELETE", `/payments/cash_register/${OWN}`, { cashId: FOREIGN }],
    ["POST", "/payments/payment_methods", { storeCode: STORE_A, created_by: FOREIGN }],
    ["GET", `/payments/payment_methods/${FOREIGN}`],
    ["PATCH", `/payments/payment_methods/${FOREIGN}`, {}],
    ["DELETE", `/payments/payment_methods/${FOREIGN}`],
    ["GET", `/payments/${FOREIGN}`],
    ["POST", "/payments", { storeCode: STORE_A, userCreate: FOREIGN }],
    ["POST", "/payments", { storeCode: STORE_A, accountId: FOREIGN }],
    ["POST", "/payments", { storeCode: STORE_A, method: FOREIGN }],
    ["DELETE", "/payments", { payments: [OWN, FOREIGN] }],
    ["GET", `/reports/quantify_sales_by_product?storeCode=${STORE_A}&product=${OWN}&product=${FOREIGN}`],
    ["GET", `/reports/quantify_sales_by_product?storeCode=${STORE_A}&category=${FOREIGN}`],
    ["GET", `/reports/sales_by_products?storeCode=${STORE_A}&category=${FOREIGN}`],
    ["GET", `/reports/paymentsByCashregister/${FOREIGN}`],
    ["DELETE", `/orders/${FOREIGN}`],
    ["POST", "/orders", { storeCode: STORE_A, createdBy: FOREIGN }],
    ["POST", "/orders", { storeCode: STORE_A, accountId: FOREIGN }],
    ["PUT", `/orders/set_preparation/${FOREIGN}`, {}],
    ["PUT", "/orders/set_preparation_batch", [{ id: FOREIGN }]],
    ["PATCH", `/orders/change_seller/${FOREIGN}`, {}],
    ["PATCH", `/orders/change_seller/${OWN}`, { userTo: FOREIGN }],
    ["PATCH", `/orders/discount_apply/${FOREIGN}`, {}],
    ["PATCH", `/orders/delivery_orders/${STORE_A}/${OWN}`, { orderId: FOREIGN }],
];

describe("isolamento entre estabelecimentos", () => {
    for (const [status, label, cases] of [[403, "recusa outra loja", foreignStore], [404, "oculta registros de outra loja", foreignRecord]] as const) {
        it(label, async () => {
            for (const [method, path, body] of cases)
                assert.equal(await call(method, path, "admin", body), status, `${method} ${path} ${JSON.stringify(body ?? "")}`);
        });
    }

    it("admin não exclui usuário de outra loja", async () => {
        assert.equal(await call("DELETE", `/users/${FOREIGN}`, "admin"), 403);
    });

    it("dados da loja: operador não altera; só o superusuário cria", async () => {
        assert.equal(await call("PUT", `/establishments/${STORE_A}`, "operator", { pixKey: "x" }), 403);
        assert.equal(await call("POST", "/establishments", "admin", {}), 403);
        assert.equal(await call("POST", "/establishments", "operator", {}), 403);
        assert.equal(await call("POST", "/establishments", "superUser", {}), 406);
    });

    it("formas de pagamento e relatórios são restritos ao administrador", async () => {
        const restricted: Case[] = [
            ["POST", "/payments/payment_methods", { storeCode: STORE_A }],
            ["GET", `/payments/payment_methods/${OWN}`],
            ["PATCH", `/payments/payment_methods/${OWN}`, {}],
            ["DELETE", `/payments/payment_methods/${OWN}`],
            ["GET", `/reports/quantify_sales?storeCode=${STORE_A}`],
            ["GET", `/reports/quantify_sales_by_product?storeCode=${STORE_A}`],
            ["GET", `/reports/paymentsByMethods?storeCode=${STORE_A}`],
            ["GET", `/reports/sales_by_products?storeCode=${STORE_A}`],
            ["GET", `/reports/sales_by_sellers?storeCode=${STORE_A}`],
            ["GET", `/reports/paymentsByCashregister/${OWN}`],
            ["GET", `/reports/establishment_analytic/${STORE_A}`],
        ];
        for (const [method, path, body] of restricted)
            assert.equal(await call(method, path, "operator", body), 403, `${method} ${path}`);
    });

    it("alteração de impressora por MAC é filtrada pela loja", async () => {
        mock.method(Printers, "findOne", async (filter: any) => { filters.push(filter); return null; });
        const path = "/printers/00:1A:2B:3C:4D:5E";
        assert.equal(await call("PUT", path, "operator", { name: "x" }), 404);
        assert.equal(await call("PUT", path, "superUser", { name: "x" }), 404);
        assert.equal(String(filters[0].storeCode), STORE_A);
        assert.equal(filters[1].storeCode, undefined);

        assert.equal(await call("PUT", path, "operator", { name: "x", storeCode: STORE_B }), 404);
        assert.equal(await call("PUT", path, "superUser", { name: "x", storeCode: STORE_B }), 404);
        assert.equal(String(filters[2].storeCode), STORE_A);
        assert.equal(String(filters[3].storeCode), STORE_B);
        assert.ok(filters.every((filter) => filter.deleted === false), "impressora removida não é alterada");
    });

    it("listagens sem storeCode ficam restritas à própria loja", async () => {
        assert.equal(await call("GET", "/users", "admin"), 200);
        assert.equal(await call("GET", "/establishments", "operator"), 200);
        assert.equal(String(filters[0].storeCode), STORE_A);
        assert.equal(String(filters[1]._id), STORE_A);
    });

    it("superusuário lista todas as lojas ou a escolhida", async () => {
        assert.equal(await call("GET", "/users", "superUser"), 200);
        assert.equal(await call("GET", `/establishments?storeCode=${STORE_B}`, "superUser"), 200);
        assert.equal(filters[0].storeCode, undefined);
        assert.equal(String(filters[1]._id), STORE_B);
    });
});

describe("verificadores de loja", () => {
    const run = async (handler: Function, user: object) => {
        let result: any = "não chamado";
        await handler({ autenticatedUser: user, params: {}, query: {}, body: {} }, {}, (e?: unknown) => { result = e; });
        return result;
    };
    const model = { countDocuments: countOwn };

    it("liberam a própria loja, IDs próprios e o superusuário", async () => {
        assert.equal(await run(sameStore(() => STORE_A), users.operator), undefined);
        assert.equal(await run(sameStore(() => STORE_B), users.superUser), undefined);
        assert.equal(await run(ownRecords(model, () => [OWN, OWN]), users.operator), undefined);
        assert.equal(await run(ownRecords(model, () => undefined), users.operator), undefined);
        assert.equal(await run(ownRecords(model, () => FOREIGN), users.superUser), undefined);
    });

    it("recusam valores que não sejam texto", async () => {
        assert.equal((await run(sameStore(() => [STORE_A]), users.operator)).statusCode ?? 403, 403);
        assert.ok(await run(ownRecords(model, () => ({ $ne: null })), users.operator));
        assert.ok(await run(ownRecords(model, () => UUID), users.operator));
    });
});
