import "./setup";
import "../src/dependencyInjection";
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import OrdersController from "../src/controllers/orders/ordersController";
import { MongoAppRepository } from "../src/repository/mongoAppRepository";
import Apps from "../src/models/Apps";
import compareVersions from "../src/utils/compareVersions";

const STORE = "aaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER = "bbbbbbbbbbbbbbbbbbbbbbbb";

describe("consulta de pedido por ID", () => {
    const order = {
        _id: STORE, pedidosId: 7, storeCode: STORE, orderType: "withdraw", status: "pending",
        products: [{ quantity: 1 }], paymentMethod: STORE, subTotal: 10, totalProduct: 10,
        client: { name: "Cliente", phoneNumber: "11999999999" }, firebaseToken: "token-de-aviso",
        createdBy: STORE, updatedBy: STORE, accountId: STORE,
        paymentMethodDetail: { _id: OTHER, description: "PIX", taxes: 2.5, storeCode: STORE, created_by: STORE },
        userCreate: { email: "equipe@loja.com" }, accountDetail: {}, storeCodeDetail: {}, paymentDetail: {},
    };
    const personal = ["client", "firebaseToken", "createdBy", "updatedBy", "accountId",
        "userCreate", "accountDetail", "storeCodeDetail", "paymentDetail"];

    const find = async (user?: object) => {
        const controller = new OrdersController({} as any, { findOne: async () => order } as any, {} as any, {} as any);
        let body: any, error: unknown;
        const res: any = { status: () => res, json: (value: unknown) => { body = value; } };
        await controller.findOne({ params: { id: STORE }, autenticatedUser: user } as any, res, (e: unknown) => { error = e; });
        assert.equal(error, undefined);
        return JSON.parse(JSON.stringify(body)).dados ?? JSON.parse(JSON.stringify(body));
    };

    it("sem login, ou de outra loja, não devolve dados pessoais nem internos", async () => {
        for (const user of [undefined, { group_user: "1", storeCode: OTHER }]) {
            const data = await find(user);
            for (const field of personal)
                assert.equal(field in data, false, field);
            assert.deepEqual(
                [data.pedidosId, data.status, data.subTotal, data.products.length],
                [7, "pending", 10, 1]);
        }
    });

    it("sem login, mostra só o nome da forma de pagamento", async () => {
        const data = await find();
        assert.deepEqual(data.paymentMethodDetail, { _id: OTHER, description: "PIX" });
    });

    it("a equipe da loja e o superusuário recebem o pedido completo", async () => {
        for (const user of [{ group_user: "2", storeCode: STORE }, { group_user: "99", storeCode: OTHER }]) {
            const data = await find(user);
            for (const field of personal)
                assert.equal(field in data, true, field);
        }
    });
});

describe("versão mínima do aplicativo", () => {
    afterEach(() => mock.restoreAll());

    it("compara número por número", () => {
        assert.ok(compareVersions("2.7.0", "2.6.0") > 0);
        assert.ok(compareVersions("2.10.0", "2.9.9") > 0);
        assert.ok(compareVersions("3.0.0", "2.10.0") > 0);
        assert.equal(compareVersions("2.7", "2.7.0"), 0);
        assert.equal(compareVersions("2.7.0", "2.7.0+32"), 0);
    });

    it("só recusa quem está abaixo da versão cadastrada", async () => {
        mock.method(Apps, "findOne", async () => ({ version: "2.7.0" }));
        const repository = new MongoAppRepository();
        await assert.rejects(repository.validateVersion("gestor", "2.6.0"));
        await repository.validateVersion("gestor", "2.7.0");
        await repository.validateVersion("gestor", "3.0.0");
    });
});
