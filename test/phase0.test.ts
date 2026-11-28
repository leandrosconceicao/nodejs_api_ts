import { alerts } from "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import express from "express";
import router from "../src/routes/index";
import errorCatcher from "../src/middlewares/errorCatcher";
import { Users } from "../src/models/Users";
import { Orders } from "../src/models/Orders";
import Apps from "../src/models/Apps";
import { establishmentUpdateValidation } from "../src/models/Establishments";
import TokenGenerator from "../src/utils/tokenGenerator";
import PassGenerator from "../src/utils/passGenerator";
import fireAndReport from "../src/utils/fireAndReport";
import redact from "../src/utils/redact";

const STORE_A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const STORE_B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const MISSING_ID = "cccccccccccccccccccccccc";

const makeUser = (id: string, group_user: "1" | "2" | "99", storeCode = STORE_A, extra = {}) => ({
    id, _id: id, group_user, storeCode, isActive: true, username: id, email: `${id}@teste`,
    pass: new PassGenerator("senha-atual").build(), changePassword: false, updatedBy: "", ...extra,
});

const users = {
    operator: makeUser("111111111111111111111111", "2"),
    colleague: makeUser("222222222222222222222222", "2"),
    admin: makeUser("333333333333333333333333", "1"),
    otherStore: makeUser("444444444444444444444444", "2", STORE_B),
    superUser: makeUser("555555555555555555555555", "99"),
    removed: makeUser("666666666666666666666666", "1", STORE_A, { deleted: true }),
};

let server: Server;
let url: string;
let updates: Array<{ id: string, data: any }> = [];

const call = (method: string, path: string, as?: keyof typeof users, body?: object, headers = {}) =>
    fetch(url + path, {
        method,
        headers: {
            "content-type": "application/json",
            ...(as ? { authorization: TokenGenerator.generate(users[as] as any) } : {}),
            ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
    }).then((r) => r.status);

before(() => {
    mock.method(Users, "findById", (id: string) => {
        const user = Object.values(users).find((u) => u.id === id);
        return user ? { ...user, populate: async () => user } : { populate: async () => null };
    });
    mock.method(Users, "findByIdAndUpdate", async (id: string, data: any) => {
        updates.push({ id, data });
        return { ...Object.values(users).find((u) => u.id === id), ...data };
    });
    mock.method(Users, "create", async (data: any) => data);
    mock.method(Orders, "findByIdAndUpdate", async () => null);
    mock.method(Orders, "countDocuments", async () => 0);
    mock.method(Apps, "create", async (data: any) => data);

    const app = express();
    app.use(express.json());
    router(app);
    app.use(errorCatcher);
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => { server.close(); });
beforeEach(() => { updates = []; });

describe("permissões de usuários", () => {
    const patch = (as: keyof typeof users, target: keyof typeof users, body: object) =>
        call("PATCH", `/users/${users[target].id}`, as, body);

    it("operador não se promove nem altera outro usuário", async () => {
        assert.equal(await patch("operator", "operator", { group_user: "99" }), 403);
        assert.equal(await patch("operator", "colleague", { pass: "nova" }), 403);
        assert.equal(await patch("operator", "operator", { changePassword: true }), 403);
        assert.equal(updates.length, 0);
    });

    it("própria senha não é trocada sem a senha atual", async () => {
        assert.equal(await patch("operator", "operator", { pass: "nova" }), 400);
        const path = `/users/update_basic_info/${users.operator.id}`;
        assert.equal(await call("PUT", path, "operator", { newPass: "nova" }), 400);
        assert.equal(await call("PUT", path, "operator", { newPass: "nova", confirmationPass: "errada" }), 400);
        assert.equal(updates.length, 0);
        assert.equal(await call("PUT", path, "operator", { newPass: "nova", confirmationPass: "senha-atual" }), 200);
        assert.equal(updates[0].data.changePassword, false);
    });

    it("operador mantém a edição dos próprios dados", async () => {
        assert.equal(await patch("operator", "operator", { username: "novo", token: "abc", group_user: "2" }), 200);
    });

    it("admin edita a própria loja, mas não outra nem um superusuário", async () => {
        assert.equal(await patch("admin", "operator", { pass: "nova", isActive: false }), 200);
        assert.notEqual(updates[0].data.pass, "nova");
        assert.equal(await patch("admin", "otherStore", { username: "x" }), 403);
        assert.equal(await patch("admin", "superUser", { pass: "nova" }), 403);
        assert.equal(await patch("admin", "operator", { group_user: "99" }), 403);
        assert.equal(await patch("admin", "operator", { storeCode: STORE_B }), 403);
    });

    it("criação respeita perfil e loja", async () => {
        const body = { email: "a@b", pass: "x", username: "x", storeCode: STORE_A };
        assert.equal(await call("POST", "/users", "admin", { ...body, group_user: "99" }), 403);
        assert.equal(await call("POST", "/users", "admin", { ...body, storeCode: STORE_B }), 403);
        assert.equal(await call("POST", "/users", "operator", body), 401);
        assert.equal(await call("POST", "/users", "admin", { ...body, group_user: "2" }), 201);
        assert.equal(await call("POST", "/users", "superUser", { ...body, group_user: "99" }), 201);
    });

    it("usuário excluído é recusado", async () => {
        assert.equal(await patch("removed", "operator", { username: "x" }), 401);
    });
});

describe("pedidos inexistentes", () => {
    it("cancelamento retorna 404 e o servidor continua respondendo", async () => {
        assert.equal(await call("DELETE", `/orders/${MISSING_ID}`, "admin"), 404);
        assert.equal(await call("GET", "/"), 200);
    });

    it("lote de preparação retorna 404", async () => {
        const body = [{ id: MISSING_ID, isReady: true }];
        assert.equal(await call("PUT", "/orders/set_preparation_batch", "operator", body), 404);
    });

    it("falha em efeito secundário vira alerta, sem rejeição solta", async () => {
        const before = alerts.length;
        fireAndReport(Promise.reject(new Error("firebase fora do ar")));
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(alerts.length, before + 1);
    });
});

describe("rotas restritas", () => {
    it("somente superusuário altera apps", async () => {
        const body = { appsName: "app", version: "1.0.0", releaseDate: new Date().toISOString() };
        assert.equal(await call("POST", "/apps", "admin", body), 401);
        assert.equal(await call("POST", "/apps", "superUser", body), 201);
    });

    it("limpeza agendada exige o segredo", async () => {
        assert.equal(await call("DELETE", "/clean_orders_preparation"), 401);
        assert.equal(await call("DELETE", "/clean_orders_preparation", undefined, undefined, { "x-cron-secret": "errado" }), 401);
    });
});

describe("dados", () => {
    it("atualizar a loja sem tipValue preserva a taxa", () => {
        assert.equal("tipValue" in establishmentUpdateValidation.parse({ name: "Loja" }), false);
        assert.equal(establishmentUpdateValidation.parse({ tipValue: 0 }).tipValue, 0);
    });

    it("alertas mascaram credenciais e dados pessoais", () => {
        const text = redact({ email: "a@b", password: "s3", nested: { newPass: "s4", firebaseToken: "t" }, storeCode: "ok" });
        for (const secret of ["a@b", "s3", "s4", '"t"']) assert.ok(!text.includes(secret), secret);
        assert.ok(text.includes("ok"));
    });
});
