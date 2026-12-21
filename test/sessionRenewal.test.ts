import "./setup";
import "../src/dependencyInjection";
import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import express from "express";
import Jwt from "jsonwebtoken";
import errorCatcher from "../src/middlewares/errorCatcher";
import { authenticate } from "../src/middlewares/auth";
import { Users } from "../src/models/Users";
import TokenGenerator from "../src/utils/tokenGenerator";

const HOUR = 3600;
const now = () => Math.floor(Date.now() / 1000);
const user: any = { id: "111111111111111111111111", _id: "111111111111111111111111", group_user: "2", storeCode: "aaaaaaaaaaaaaaaaaaaaaaaa", isActive: true, changePassword: false, tokenVersion: 0 };

let server: Server;
let url: string;

const call = async (token: string) => {
    const response = await fetch(`${url}/protegida`, { headers: { authorization: token } });
    return { status: response.status, renewed: response.headers.get("authorization"), exposed: response.headers.get("access-control-expose-headers") };
};
const claims = (token: string) => Jwt.decode(token) as { exp: number, iat: number, auth_time: number, tv: number };

before(() => {
    mock.method(Users, "findById", () => ({ select: async () => user }));
    const app = express();
    app.get("/protegida", authenticate, (_, res) => { res.sendStatus(200); });
    app.use(errorCatcher);
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => { server.close(); mock.restoreAll(); });

describe("renovação da sessão", () => {
    it("token recente não é renovado", async () => {
        const result = await call(TokenGenerator.generate(user));
        assert.equal(result.status, 200);
        assert.equal(result.renewed, null);
    });

    it("perto de vencer recebe um token novo, que mantém a hora do login", async () => {
        const login = now() - 11 * HOUR;
        const result = await call(TokenGenerator.generate(user, login, login));
        assert.equal(result.status, 200);
        assert.equal(result.exposed, "Authorization");
        const renewed = claims(result.renewed!);
        assert.equal(renewed.auth_time, login);
        assert.ok(renewed.exp - now() > 11 * HOUR);
        // o token novo é aceito
        assert.equal((await call(result.renewed!)).status, 200);
    });

    it("nunca passa de 3 dias desde o login", async () => {
        const login = now() - 72 * HOUR + HOUR / 2;
        const token = TokenGenerator.generate(user, login, now() - 11 * HOUR);
        assert.equal(claims(token).exp, login + 72 * HOUR);
        const result = await call(token);
        assert.equal(result.status, 200);
        assert.equal(result.renewed, null);
        // perto do limite, uma renovação não estende além dele
        const almostLogin = now() - 66 * HOUR;
        const almost = TokenGenerator.generate(user, almostLogin, now() - 11 * HOUR);
        assert.equal(claims((await call(almost)).renewed!).exp, almostLogin + 72 * HOUR);
    });

    it("token de antes da renovação (sem auth_time) conta a partir da emissão", () => {
        const t = now();
        const renewed = TokenGenerator.renewed(user, { iat: t - 11 * HOUR, exp: t + HOUR }, t);
        assert.equal(claims(renewed!).auth_time, t - 11 * HOUR);
    });

    it("sessão revogada (troca de senha) continua recusada e não é renovada", async () => {
        const login = now() - 11 * HOUR;
        const token = TokenGenerator.generate({ ...user, tokenVersion: 0 }, login, login);
        user.tokenVersion = 1;
        try {
            const result = await call(token);
            assert.equal(result.status, 401);
            assert.equal(result.renewed, null);
        } finally {
            user.tokenVersion = 0;
        }
    });
});
