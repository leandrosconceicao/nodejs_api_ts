import { alerts } from "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import express from "express";
import mongoose from "mongoose";
import Jwt from "jsonwebtoken";
import router from "../src/routes/index";
import errorCatcher from "../src/middlewares/errorCatcher";
import { Users } from "../src/models/Users";
import { Orders } from "../src/models/Orders";
import Apps from "../src/models/Apps";
import { establishmentUpdateValidation } from "../src/models/Establishments";
import TokenGenerator from "../src/utils/tokenGenerator";
import crypto from "crypto";
import fireAndReport from "../src/utils/fireAndReport";
import redact from "../src/utils/redact";
import { verifyPassword } from "../src/utils/passwords";

const STORE_A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const STORE_B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const MISSING_ID = "cccccccccccccccccccccccc";

const makeUser = (id: string, group_user: "1" | "2" | "99", storeCode = STORE_A, extra = {}) => ({
    id, _id: id, group_user, storeCode, isActive: true, username: id, email: `${id}@teste`,
    pass: crypto.scryptSync("senha-atual", "salt", 64).toString("hex"), changePassword: false, updatedBy: "", ...extra,
});

const users = {
    operator: makeUser("111111111111111111111111", "2"),
    colleague: makeUser("222222222222222222222222", "2"),
    admin: makeUser("333333333333333333333333", "1"),
    otherStore: makeUser("444444444444444444444444", "2", STORE_B),
    superUser: makeUser("555555555555555555555555", "99"),
    removed: makeUser("666666666666666666666666", "1", STORE_A, { deleted: true }),
    removedSuper: makeUser("777777777777777777777777", "99", STORE_A, { deleted: true }),
    inactive: makeUser("888888888888888888888888", "2", STORE_A, { isActive: false }),
    revoked: makeUser("999999999999999999999999", "2", STORE_A, { tokenVersion: 1 }),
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
        const found = user ? { ...user } : null;
        return { select: async () => found, populate: async () => found };
    });
    mock.method(Users, "findByIdAndUpdate", async (id: string, data: any) => {
        updates.push({ id, data });
        return { ...Object.values(users).find((u) => u.id === id), ...data };
    });
    mock.method(Users, "findOneAndUpdate", async (filter: any, data: any) => {
        updates.push({ id: String(filter._id), data });
        return users.operator;
    });
    mock.method(Users, "countDocuments", async (filter: any) =>
        filter._id.$in.filter((id: string) => Object.values(users).some((u) => u.id === id && u.storeCode === filter.storeCode)).length);
    mock.method(Users, "create", async (data: any) => data);
    mock.method(Orders, "findByIdAndUpdate", async () => null);
    mock.method(mongoose.connection, "transaction", async (work: any) => work(undefined));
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
        assert.equal(await patch("operator", "colleague", { pass: "nova-senha" }), 403);
        assert.equal(await patch("operator", "operator", { changePassword: true }), 403);
        assert.equal(updates.length, 0);
    });

    it("própria senha não é trocada sem a senha atual", async () => {
        assert.equal(await patch("operator", "operator", { pass: "nova-senha" }), 400);
        const path = `/users/update_basic_info/${users.operator.id}`;
        assert.equal(await call("PUT", path, "operator", { newPass: "nova-senha" }), 400);
        assert.equal(await call("PUT", path, "operator", { newPass: "nova-senha", confirmationPass: "errada" }), 400);
        assert.equal(updates.length, 0);
        assert.equal(await call("PUT", path, "operator", { newPass: "nova-senha", confirmationPass: "senha-atual" }), 200);
        assert.equal(updates[0].data.changePassword, false);
    });

    it("operador mantém a edição dos próprios dados", async () => {
        assert.equal(await patch("operator", "operator", { username: "novo", token: "abc", group_user: "2" }), 200);
    });

    it("admin edita a própria loja, mas não outra nem um superusuário", async () => {
        assert.equal(await patch("admin", "operator", { pass: "nova-senha", isActive: false }), 200);
        assert.notEqual(updates[0].data.pass, "nova-senha");
        assert.equal(await patch("admin", "otherStore", { username: "x" }), 403);
        assert.equal(await patch("admin", "superUser", { pass: "nova-senha" }), 403);
        assert.equal(await patch("admin", "operator", { group_user: "99" }), 403);
        assert.equal(await patch("admin", "operator", { storeCode: STORE_B }), 403);
    });

    it("criação respeita perfil e loja", async () => {
        const body = { email: "a@b", pass: "senha-de-teste", username: "x", storeCode: STORE_A };
        assert.equal(await call("POST", "/users", "admin", { ...body, group_user: "99" }), 403);
        assert.equal(await call("POST", "/users", "admin", { ...body, storeCode: STORE_B }), 403);
        assert.equal(await call("POST", "/users", "operator", body), 403);
        assert.equal(await call("POST", "/users", "admin", { ...body, group_user: "2" }), 201);
        assert.equal(await call("POST", "/users", "superUser", { ...body, group_user: "99" }), 201);
    });

    it("usuário excluído é recusado", async () => {
        assert.equal(await patch("removed", "operator", { username: "x" }), 401);
    });
});

describe("pedidos inexistentes", () => {
    it("cancelamento retorna 404 e o servidor continua respondendo", async () => {
        assert.equal(await call("DELETE", `/orders/${MISSING_ID}`, "superUser"), 404);
        assert.equal(await call("GET", "/"), 200);
    });

    it("lote de preparação retorna 404", async () => {
        const body = [{ id: MISSING_ID, isReady: true }];
        assert.equal(await call("PUT", "/orders/set_preparation_batch", "superUser", body), 404);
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
        assert.equal(await call("POST", "/apps", "admin", body), 403);
        assert.equal(await call("POST", "/apps", "superUser", body), 201);
    });

    it("limpeza agendada exige o segredo", async () => {
        assert.equal(await call("DELETE", "/clean_orders_preparation"), 401);
        assert.equal(await call("DELETE", "/clean_orders_preparation", undefined, undefined, { "x-cron-secret": "errado" }), 401);
    });
});

describe("autenticação", () => {
    const get = (authorization?: string) =>
        call("GET", `/users/${users.operator.id}`, undefined, undefined, authorization ? { authorization } : {});
    const tokenFor = (user: object) => TokenGenerator.generate(user as any);

    it("aceita o token com e sem Bearer", async () => {
        const token = tokenFor(users.operator);
        assert.equal(await get(token), 200);
        assert.equal(await get(`Bearer ${token}`), 200);
    });

    it("recusa token ausente, inválido, no formato antigo ou com outro algoritmo", async () => {
        const claims = { id: users.operator.id, tv: 0 };
        const options = { issuer: "nodejs-api", audience: "nodejs-api-clients" };
        const key = process.env.CHAVE_JWT!;
        assert.equal(await get(), 401);
        assert.equal(await get("abc"), 401);
        assert.equal(await get(Jwt.sign({ id: users.operator.id, group_user: "2" }, key)), 401);
        assert.equal(await get(Jwt.sign(claims, key, { ...options, algorithm: "HS512" })), 401);
        assert.equal(await get(Jwt.sign(claims, key, { ...options, audience: "outro" })), 401);
        assert.equal(await get(Jwt.sign(claims, key, { ...options, expiresIn: -1 })), 401);
        assert.equal(await get(Jwt.sign({ id: users.operator.id }, key, options)), 401);
    });

    it("recusa usuário inexistente, excluído ou com token revogado", async () => {
        assert.equal(await get(tokenFor({ ...users.operator, id: MISSING_ID })), 401);
        assert.equal(await get(tokenFor(users.removed)), 401);
        assert.equal(await call("POST", "/apps", "removedSuper", {}), 401);
        assert.equal(await get(tokenFor({ ...users.revoked, tokenVersion: 0 })), 401);
        assert.equal(await get(tokenFor(users.revoked)), 200);
        assert.equal(await get(tokenFor(users.inactive)), 403);
    });

    it("usa o perfil do banco, não o do token", async () => {
        const authorization = tokenFor({ ...users.operator, group_user: "99" });
        assert.equal(await call("POST", "/apps", undefined, {}, { authorization }), 403);
    });

    it("troca de senha e exclusão revogam os tokens", async () => {
        const revoke = { tokenVersion: 1 };
        await call("PATCH", `/users/${users.operator.id}`, "admin", { username: "x" });
        assert.equal(updates[0].data.$inc, undefined);
        await call("PATCH", `/users/${users.operator.id}`, "admin", { pass: "nova-senha" });
        assert.deepEqual(updates[1].data.$inc, revoke);
        await call("PATCH", `/users/${users.operator.id}`, "admin", { changePassword: true });
        assert.deepEqual(updates[2].data.$inc, revoke);
        await call("DELETE", `/users/${users.operator.id}`, "admin");
        assert.deepEqual(updates[3].data.$inc, revoke);
    });

    it("chave curta impede a inicialização", () => {
        const key = process.env.CHAVE_JWT;
        process.env.CHAVE_JWT = "curta";
        try {
            assert.throws(() => TokenGenerator.assertKey(), /CHAVE_JWT/);
        } finally {
            process.env.CHAVE_JWT = key;
        }
    });
});

describe("senha nova e redefinição", () => {
    const reset = async (target: keyof typeof users) => {
        const response = await fetch(`${url}/users/${users[target].id}`, {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization: TokenGenerator.generate(users.admin as any) },
            body: JSON.stringify({ changePassword: true }),
        });
        const { dados } = await response.json() as any;
        return { response, dados };
    };

    it("exige pelo menos oito caracteres", async () => {
        const body = { email: "a@b", username: "x", storeCode: STORE_A };
        assert.equal(await call("POST", "/users", "admin", { ...body, pass: "1234567" }), 406);
        assert.equal(await call("PATCH", `/users/${users.operator.id}`, "admin", { pass: "1234567" }), 406);
        assert.equal(await call("PUT", `/users/update_basic_info/${users.operator.id}`, "operator", { newPass: "1234567", confirmationPass: "senha-atual" }), 406);
        assert.equal(updates.length, 0);
    });

    it("não aceita repetir a senha atual", async () => {
        const body = { newPass: "senha-atual", confirmationPass: "senha-atual" };
        assert.equal(await call("PUT", `/users/update_basic_info/${users.operator.id}`, "operator", body), 400);
    });

    it("cada redefinição gera uma senha temporária diferente", async () => {
        const first = await reset("operator");
        const second = await reset("colleague");
        assert.equal(first.response.status, 200);
        assert.equal(first.response.headers.get("cache-control"), "no-store");
        assert.match(first.dados.temporaryPassword, /^[a-zA-Z2-9]{10}$/);
        assert.notEqual(first.dados.temporaryPassword, second.dados.temporaryPassword);
        assert.equal(first.dados.pass, undefined);
        assert.equal(await verifyPassword(first.dados.temporaryPassword, updates[0].data.pass), true);
        assert.equal(updates[0].data.changePassword, true);
        assert.ok(!redact(first.dados).includes(first.dados.temporaryPassword));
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
