import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { Server } from "node:http";
import express from "express";
import router from "../src/routes/index";
import errorCatcher from "../src/middlewares/errorCatcher";
import { defaultBody } from "../src/middlewares/bodyLimits";
import { Users } from "../src/models/Users";
import { hashPassword, isLegacyHash, verifyPassword } from "../src/utils/passwords";

const legacy = (password: string) => crypto.scryptSync(password, "salt", 64).toString("hex");
const user = (extra: object) => ({
    _id: "111111111111111111111111", id: "111111111111111111111111", email: "a@teste", username: "a",
    group_user: "2", storeCode: "aaaaaaaaaaaaaaaaaaaaaaaa", isActive: true, pass: legacy("certa"), ...extra,
});

let server: Server;
let url: string;
let accounts: any[] = [];
let updates: any[] = [];

const call = async (method: string, path: string, body?: object) =>
    (await fetch(url + path, {
        method,
        headers: { "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
    })).status;

const login = (email: string, password: string) => call("POST", "/users/authentication", { email, password });

before(() => {
    mock.method(Users, "find", (filter: any) => ({ populate: async () => accounts.filter((a) => a.email === filter.email) }));
    mock.method(Users, "updateOne", async (filter: any, data: any) => { updates.push({ filter, data }); });

    const app = express();
    app.use(defaultBody);
    router(app);
    app.use(errorCatcher);
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => { server.close(); });
beforeEach(() => { updates = []; });

describe("senhas", () => {
    it("cada hash tem o próprio salt", async () => {
        const [a, b] = await Promise.all([hashPassword("x"), hashPassword("x")]);
        assert.notEqual(a, b);
        assert.equal(isLegacyHash(a), false);
        assert.equal(await verifyPassword("x", a), true);
        assert.equal(await verifyPassword("y", a), false);
        assert.equal(await verifyPassword("x", "lixo"), false);
        assert.equal(await verifyPassword("x", undefined), false);
    });

    it("login aceita o hash antigo e o converte, sem revogar tokens", async () => {
        accounts = [user({ email: "antigo@teste" })];
        assert.equal(await login("antigo@teste", "certa"), 200);
        assert.equal(updates.length, 1);
        assert.deepEqual(Object.keys(updates[0].data), ["pass"]);
        assert.equal(await verifyPassword("certa", updates[0].data.pass), true);
    });

    it("hash atual não é regravado", async () => {
        accounts = [user({ email: "novo@teste", pass: await hashPassword("certa") })];
        assert.equal(await login("novo@teste", "certa"), 200);
        assert.equal(updates.length, 0);
    });

    it("e-mail em várias lojas usa a conta ativa com a senha informada", async () => {
        accounts = [
            user({ email: "multi@teste", isActive: false }),
            user({ email: "multi@teste", pass: legacy("outra") }),
        ];
        assert.equal(await login("multi@teste", "certa"), 403);
        assert.equal(await login("multi@teste", "outra"), 200);
        assert.equal(await login("multi@teste", "errada"), 401);
    });
});

describe("limites", () => {
    it("bloqueia o login depois de dez falhas, por e-mail", async () => {
        accounts = [];
        for (let i = 0; i < 10; i++)
            assert.equal(await login("alvo@teste", "errada"), 401);
        assert.equal(await login("alvo@teste", "errada"), 429);
        assert.equal(await login("ALVO@teste", "errada"), 429);
        assert.equal(await login("outro@teste", "errada"), 401);
    });

    it("limita pedidos sem login", async () => {
        const statuses = [];
        for (let i = 0; i < 21; i++)
            statuses.push(await call("POST", "/orders", { orderType: "frontDesk" }));
        assert.equal(statuses[19], 401);
        assert.equal(statuses[20], 429);
    });

    it("corpo grande só é lido em rota de imagem autenticada", async () => {
        const body = { image: "a".repeat(2 * 1024 * 1024) };
        assert.equal(await call("POST", "/users/authentication", body), 413);
        assert.equal(await call("PATCH", "/users/1", body), 413);
        assert.equal(await call("POST", "/products", body), 401);
        assert.equal(await call("POST", "/categories", body), 401);
        assert.equal(await call("PUT", "/categories/1", body), 401);
    });
});
