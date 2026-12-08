import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Server } from "node:http";
import express from "express";
import router from "../src/routes/index";
import errorCatcher from "../src/middlewares/errorCatcher";
import { Users } from "../src/models/Users";
import TokenGenerator from "../src/utils/tokenGenerator";
import FirebaseSession from "../src/utils/cloud/firebaseSession";

const STORE_A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const STORE_B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const operatorA = { id: "222222222222222222222222", _id: "222222222222222222222222", group_user: "2", storeCode: STORE_A, isActive: true, username: "op", email: "op@teste" };

let server: Server;
let url: string;
let signed: { uid: string, claims: any }[] = [];

before(() => {
    mock.method(Users, "findById", () => ({ select: async () => operatorA, populate: async () => operatorA }));
    mock.method(FirebaseSession, "sign", async (uid: string, claims: object) => { signed.push({ uid, claims }); return "token-do-firebase"; });
    const app = express();
    app.use(express.json());
    router(app);
    app.use(errorCatcher);
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => { server.close(); mock.restoreAll(); });
beforeEach(() => { signed = []; });

describe("token do Firebase", () => {
    it("exige login", async () => {
        const res = await fetch(`${url}/users/firebase_token`, { method: "POST" });

        assert.equal(res.status, 401);
        assert.equal(signed.length, 0);
    });

    it("usa a loja e o perfil do usuário no banco, não os da requisição", async () => {
        const res = await fetch(`${url}/users/firebase_token`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: TokenGenerator.generate(operatorA as any) },
            body: JSON.stringify({ storeCode: STORE_B, group_user: "99" }),
        });

        assert.equal(res.status, 200);
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.equal((await res.json() as any).dados.token, "token-do-firebase");
        assert.deepEqual(signed, [{ uid: operatorA.id, claims: { storeCode: STORE_A, group_user: "2" } }]);
    });
});

/** Avalia database.rules.json como o Firebase: concede se alguma regra do caminho conceder. */
type Auth = { token: { storeCode?: string, group_user?: string } } | null;
const rules = JSON.parse(fs.readFileSync("database.rules.json", "utf8")).rules;

function allowed(kind: ".read" | ".write", path: string, auth: Auth) {
    const vars: Record<string, string> = {};
    let node = rules;
    const grants = [node[kind]];
    for (const segment of path.split("/")) {
        const key = segment in node ? segment : Object.keys(node).find((k) => k.startsWith("$"));
        if (!key) break;
        if (key.startsWith("$")) vars[key] = segment;
        node = node[key];
        grants.push(node[kind]);
    }
    return grants.some((rule) => rule === true || (typeof rule === "string" &&
        new Function("auth", ...Object.keys(vars), `return ${rule}`)(auth, ...Object.values(vars)) === true));
}

const as = (storeCode: string, group_user = "2"): Auth => ({ token: { storeCode, group_user } });

describe("regras do Realtime Database", () => {
    for (const prefix of ["", "development/"]) {
        describe(prefix || "produção", () => {
            const at = (...parts: string[]) => prefix + parts.join("/");

            it("fila de impressão e preparação: só da própria loja (ou superusuário)", () => {
                for (const node of ["spool", "preparation"]) {
                    assert.equal(allowed(".read", at(STORE_A, node), null), false, `${node} anônimo`);
                    assert.equal(allowed(".read", at(STORE_A, node), as(STORE_B)), false, `${node} outra loja`);
                    assert.equal(allowed(".read", at(STORE_A, node), as(STORE_A)), true, `${node} própria loja`);
                    assert.equal(allowed(".read", at(STORE_A, node), as(STORE_B, "99")), true, `${node} superusuário`);
                }
            });

            it("a fila de impressão aceita escrita só da própria loja; preparação nunca pelo app", () => {
                assert.equal(allowed(".write", at(STORE_A, "spool", "item"), null), false);
                assert.equal(allowed(".write", at(STORE_A, "spool", "item"), as(STORE_B)), false);
                assert.equal(allowed(".write", at(STORE_A, "spool", "item"), as(STORE_A)), true);
                for (const node of ["preparation", "withdraw/x", "delivery/x", "parameters"])
                    assert.equal(allowed(".write", at(STORE_A, node), as(STORE_A, "99")), false, node);
            });

            it("acompanhamento público: um pedido por vez, sem listar a pasta", () => {
                for (const node of ["withdraw", "delivery"]) {
                    assert.equal(allowed(".read", at(STORE_A, node, "pedido1"), null), true, `${node}/id`);
                    assert.equal(allowed(".read", at(STORE_A, node), null), false, `${node} lista`);
                }
                assert.equal(allowed(".read", at(STORE_A, "parameters"), null), true);
            });

            it("não se lê a loja inteira nem a raiz", () => {
                assert.equal(allowed(".read", at(STORE_A), as(STORE_A, "99")), false);
                assert.equal(allowed(".read", "", as(STORE_A, "99")), false);
            });
        });
    }
});
