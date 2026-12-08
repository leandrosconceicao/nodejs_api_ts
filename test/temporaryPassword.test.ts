import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import express from "express";
import router from "../src/routes/index";
import errorCatcher from "../src/middlewares/errorCatcher";
import { Users } from "../src/models/Users";
import TokenGenerator from "../src/utils/tokenGenerator";
import { hashPassword } from "../src/utils/passwords";

const STORE = "aaaaaaaaaaaaaaaaaaaaaaaa";
const makeUser = (id: string, group_user: "1" | "2", changePassword: boolean) =>
    ({ id, _id: id, group_user, storeCode: STORE, isActive: true, changePassword, username: id, email: `${id}@teste`, pass: "" });

const pending = makeUser("111111111111111111111111", "1", true);
const colleague = makeUser("222222222222222222222222", "2", false);
const admin = makeUser("333333333333333333333333", "1", false);
const users = [pending, colleague, admin];

let server: Server;
let url: string;
let updates: any[] = [];

const call = async (method: string, path: string, as: typeof pending, body?: object) => {
    const response = await fetch(url + path, {
        method,
        headers: { "content-type": "application/json", authorization: TokenGenerator.generate(as as any) },
        body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.text() };
};

before(async () => {
    pending.pass = await hashPassword("temporaria-123");
    mock.method(Users, "findById", (id: string) => {
        const user = users.find((u) => u.id === id) ?? null;
        return { select: async () => user, populate: async () => user };
    });
    mock.method(Users, "findByIdAndUpdate", async (id: string, update: object) => {
        updates.push(update);
        return users.find((u) => u.id === id);
    });
    mock.method(Users, "countDocuments", async () => 1);
    const app = express();
    app.use(express.json());
    router(app);
    app.use(errorCatcher);
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => { server.close(); mock.restoreAll(); });
beforeEach(() => { updates = []; });

describe("senha temporária", () => {
    it("bloqueia as demais rotas até a troca", async () => {
        const routes: Array<[string, string]> = [
            ["GET", `/users?storeCode=${STORE}`],
            ["GET", `/users/${pending.id}`],
            ["PATCH", `/users/${pending.id}`],
            ["POST", "/users/firebase_token"],
            ["GET", `/orders?storeCode=${STORE}`],
        ];
        for (const [method, path] of routes) {
            const result = await call(method, path, pending, method === "GET" ? undefined : {});
            assert.equal(result.status, 403, `${method} ${path}`);
            assert.match(result.body, /senha temporária/, `${method} ${path}`);
        }
    });

    it("não libera a rota de troca para o cadastro de outra pessoa", async () => {
        const result = await call("PUT", `/users/update_basic_info/${colleague.id}`, pending, { username: "x" });
        assert.equal(result.status, 403);
        assert.equal(updates.length, 0);
    });

    it("permite trocar a própria senha, o que encerra a obrigação", async () => {
        const result = await call("PUT", `/users/update_basic_info/${pending.id}`, pending,
            { newPass: "definitiva-456", confirmationPass: "temporaria-123" });
        assert.equal(result.status, 200, result.body);
        assert.equal(updates[0].changePassword, false);
        assert.deepEqual(updates[0].$inc, { tokenVersion: 1 });
    });

    it("editar o usuário não cancela a obrigação", async () => {
        const result = await call("PATCH", `/users/${pending.id}`, admin, { username: "novo nome", changePassword: false });
        assert.equal(result.status, 200, result.body);
        assert.equal("changePassword" in updates[0], false);
    });
});
