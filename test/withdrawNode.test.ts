import "./setup";
import "../src/dependencyInjection";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import CloudService from "../src/utils/cloud/cloudService";
import { OrderType } from "../src/models/Orders";

const order: any = {
    _id: "ped1",
    pedidosId: 42,
    storeCode: "loja1",
    orderType: OrderType.withdraw,
    status: "pending",
    createdAt: new Date("2026-03-10T14:30:00Z"),
    firebaseToken: "token-do-aparelho",
    client: { name: "Ana", phoneNumber: "11999999999", email: "ana@exemplo.com", cgc: "12345678901" },
    userCreate: { username: "op" },
    subTotal: 30,
    products: [{ productName: "Pizza", quantity: 1 }],
};

class FakeCloud extends CloudService {
    writes: { path: string[], value: unknown }[] = [];
    constructor() { super({} as any, {} as any, {} as any); }
    protected storeRef(storeCode: string): any {
        const path = [storeCode];
        const ref: any = {
            child: (name: string) => { path.push(name); return ref; },
            set: async (value: unknown) => { this.writes.push({ path: [...path], value }); },
        };
        return ref;
    }
}

describe("nó de retirada no Realtime Database", () => {
    it("não leva dados pessoais do cliente nem o token do aparelho", () => {
        const node = CloudService.withdrawNode(order);

        assert.deepEqual(node, {
            _id: "ped1",
            pedidosId: 42,
            storeCode: "loja1",
            orderType: OrderType.withdraw,
            status: "pending",
            createdAt: "2026-03-10T14:30:00.000Z",
        });
        const text = JSON.stringify(node);
        for (const secret of ["Ana", "11999999999", "ana@exemplo.com", "12345678901", "token-do-aparelho", "Pizza"]) {
            assert.equal(text.includes(secret), false, secret);
        }
    });

    it("grava e atualiza o nó substituindo o conteúdo, para apagar dados antigos", async () => {
        const cloud = new FakeCloud();
        await cloud.addWithdrawOrder(order);
        await cloud.updateWithdrawOrder({ ...order, status: "accepted" });

        assert.equal(cloud.writes.length, 2);
        assert.deepEqual(cloud.writes[0].path, ["loja1", "withdraw", "ped1"]);
        assert.equal((cloud.writes[1].value as any).status, "accepted");
        assert.equal("client" in (cloud.writes[1].value as object), false);
    });

    it("ignora pedidos que não são de retirada", async () => {
        const cloud = new FakeCloud();
        await cloud.addWithdrawOrder({ ...order, orderType: OrderType.frontDesk });
        assert.equal(cloud.writes.length, 0);
    });
});
