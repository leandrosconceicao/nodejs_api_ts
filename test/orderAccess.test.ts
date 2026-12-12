import { z } from "zod";
import "./setup";
import "../src/dependencyInjection";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import express from "express";
import router from "../src/routes/index";
import errorCatcher from "../src/middlewares/errorCatcher";
import { restrictCustomerOrder } from "../src/middlewares/orderAccess";

const STORE = "aaaaaaaaaaaaaaaaaaaaaaaa";

let server: Server;
let url: string;

const call = async (method: string, path: string, body?: object, headers = {}) =>
    (await fetch(url + path, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined,
    })).status;

before(() => {
    const app = express();
    app.use(express.json());
    router(app);
    app.use(errorCatcher);
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => { server.close(); });

describe("pedidos sem login", () => {
    it("só permite retirada; balcão e conta exigem token", async () => {
        for (const orderType of [undefined, "frontDesk", "account", "delivery"])
            assert.equal(await call("POST", "/orders", { storeCode: STORE, orderType }), 401, String(orderType));
        // chega à validação do pedido
        assert.equal(await call("POST", "/orders", { storeCode: STORE, orderType: "withdraw" }), 406);
    });

    it("token inválido é recusado, mesmo em pedido de retirada", async () => {
        assert.equal(await call("POST", "/orders", { orderType: "withdraw" }, { authorization: "abc" }), 401);
    });

    it("cancelamento de delivery exige token", async () => {
        assert.equal(await call("DELETE", `/orders/delivery_orders/${STORE}/${STORE}`), 401);
    });

    const restrict = (user: object | undefined, body: object) => {
        const req: any = { autenticatedUser: user, body };
        restrictCustomerOrder(req, {} as any, () => {});
        return req.body;
    };
    const order = {
        orderType: "withdraw", storeCode: STORE, discount: 90, status: "finished", createdBy: STORE,
        accountId: STORE, updated_by: STORE, pedidosId: 1, products: [{ setupIsFinished: true, quantity: 1 }],
        client: { name: "Ana", phoneNumber: "11999999999" },
    };

    it("o servidor define os campos exclusivos da loja", () => {
        assert.deepEqual(restrict(undefined, order), {
            orderType: "withdraw", storeCode: STORE, discount: 0, status: "pending",
            products: [{ setupIsFinished: false, quantity: 1 }],
            client: { name: "Ana", phoneNumber: "11999999999" },
        });
    });

    it("retirada sem login valida nome e telefone, como o delivery", () => {
        const rejected = (client: object | undefined) => {
            let error: any;
            restrictCustomerOrder({ body: { ...order, client } } as any, {} as any, (e?: any) => { error = e; });
            return error instanceof z.ZodError;
        };
        assert.ok(rejected(undefined));
        assert.ok(rejected({ name: "A", phoneNumber: "11999999999" }));
        assert.ok(rejected({ name: "Ana", phoneNumber: "12345" }));
        assert.ok(!rejected({ name: " Ana ", phoneNumber: "11999999999" }));
    });

    it("pedido da loja não é alterado", () => {
        assert.equal(restrict({ group_user: "2" }, order), order);
    });
});
