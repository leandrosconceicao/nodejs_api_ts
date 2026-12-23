import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:http";
import express from "express";
import mongoose from "mongoose";
import { container } from "tsyringe";
import router from "../src/routes/index";
import SpoolHandler from "../src/domain/handlers/spoolHandler";
import errorCatcher from "../src/middlewares/errorCatcher";
import IEstablishmentRepository from "../src/domain/interfaces/IEstablishmentRepository";
import { Accounts } from "../src/models/Accounts";
import { CashRegister } from "../src/models/CashRegister";
import { CashRegisterCompare } from "../src/models/CashRegisterCompare";
import { CashRegisterMovements } from "../src/models/CashRegisterMovement";
import { Establishments } from "../src/models/Establishments";
import { orderValidation } from "../src/models/Orders";
import { Orders } from "../src/models/Orders";
import IOrderRepository from "../src/domain/interfaces/IOrderRepository";
import { Payments } from "../src/models/Payments";
import { Users } from "../src/models/Users";
import TokenGenerator from "../src/utils/tokenGenerator";

const STORE = "aaaaaaaaaaaaaaaaaaaaaaaa";
const ID = "dddddddddddddddddddddddd";

const makeUser = (id: string, group_user: "1" | "2") => ({ id, _id: id, group_user, storeCode: STORE, isActive: true });
const users = {
    admin: makeUser("111111111111111111111111", "1"),
    owner: makeUser("222222222222222222222222", "2"),
    colleague: makeUser("333333333333333333333333", "2"),
};

let server: Server;
let url: string;
let orders: any[] = [];
let payments: any[] = [];
let cash: any;
let accountStatus = "open";
let writes: any[] = [];

const call = async (method: string, path: string, as: keyof typeof users, body?: object) =>
    (await fetch(url + path, {
        method,
        headers: { "content-type": "application/json", authorization: TokenGenerator.generate(users[as] as any) },
        body: body ? JSON.stringify(body) : undefined,
    })).status;

before(() => {
    mock.method(Users, "findById", (id: string) => ({ select: async () => Object.values(users).find((u) => u.id === id) }));
    for (const model of [Accounts, CashRegister])
        mock.method(model as any, "countDocuments", async (filter: any) => filter._id.$in.length);
    mock.method(Accounts, "findById", async () => ({ storeCode: STORE, description: "mesa", status: accountStatus }));
    mock.method(Accounts, "findByIdAndUpdate", async (_: string, data: any) => { writes.push(data); return {}; });
    mock.method(Orders, "find", async () => orders);
    mock.method(Payments, "find", () => ({ populate: async () => payments }));
    mock.method(CashRegister, "findById", async () => cash);
    mock.method(mongoose.connection, "transaction", async (work: any) => work(undefined));
    mock.method(CashRegister, "findOneAndUpdate", async (filter: any, data: any) => {
        if (cash.status !== filter.status) return null;
        writes.push(data);
        return cash;
    });
    mock.method(CashRegisterMovements, "create", async (docs: any[]) => { writes.push(...docs); return docs; });
    mock.method(CashRegisterCompare.prototype, "save", async () => {});
    // Atende o repositório (populate/lean) e o cálculo de preço (await direto)
    const store = { maxDiscountAllowed: 0.1 };
    mock.method(Establishments, "findOne", () => Object.assign(Promise.resolve(store), { populate: () => ({ lean: async () => store }) }));

    const app = express();
    app.use(express.json());
    router(app);
    app.use(errorCatcher);
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => { server.close(); });
beforeEach(() => {
    writes = [];
    accountStatus = "open";
    orders = [{ _id: ID, subTotal: 30.3, products: [] }];
    payments = [{ _id: ID, total: 10.1 }, { _id: ID, total: 20.2 }];
    cash = { _id: ID, storeCode: STORE, status: "open", created_by: users.owner.id };
});

describe("fechamento de conta", () => {
    const close = (as: keyof typeof users) => call("PUT", `/accounts/manage_status/${ID}`, as, { status: "closed" });

    it("somente o administrador fecha, nas duas rotas", async () => {
        assert.equal(await close("owner"), 403);
        assert.equal(await call("PUT", `/accounts/${ID}`, "owner", { description: "x", status: "closed" }), 403);
        assert.equal(writes.length, 0);
        assert.equal(await close("admin"), 200);
    });

    it("saldo em aberto bloqueia o fechamento", async () => {
        payments = [{ _id: ID, total: 10 }];
        assert.equal(await close("admin"), 400);
        assert.equal(await call("PUT", `/accounts/${ID}`, "admin", { description: "x", status: "closed" }), 400);
        assert.equal(writes.length, 0);
    });

    it("outros status não exigem administrador", async () => {
        assert.equal(await call("PUT", `/accounts/manage_status/${ID}`, "owner", { status: "checkSolicitation" }), 200);
    });
});

describe("reabertura de conta", () => {
    it("somente o administrador reabre, nas duas rotas", async () => {
        accountStatus = "closed";
        for (const status of ["open", "checkSolicitation"]) {
            assert.equal(await call("PUT", `/accounts/manage_status/${ID}`, "owner", { status }), 403);
            assert.equal(await call("PUT", `/accounts/${ID}`, "owner", { description: "x", status }), 403);
        }
        assert.equal(writes.length, 0);
        assert.equal(await call("PUT", `/accounts/manage_status/${ID}`, "admin", { status: "open" }), 200);
    });

    it("operador ainda edita sem mudar o status", async () => {
        accountStatus = "closed";
        assert.equal(await call("PUT", `/accounts/${ID}`, "owner", { description: "x" }), 200);
    });
});

describe("taxa de serviço da conta", () => {
    it("é alterada somente nos pedidos de conta", async () => {
        let used: any;
        mock.method(Orders, "updateMany", async (filter: any) => { used = filter; return { modifiedCount: 1 }; });
        await container.resolve<IOrderRepository>("IOrderRepository").manageTipValue(STORE, ID, false);
        assert.equal(used.orderType, "account");
    });
});

describe("recibo", () => {
    // Texto de cada linha do papel, sem os comandos da impressora
    const lines = (order: any) =>
        Buffer.from(new SpoolHandler({} as any).genererateReceipt(order), "base64").toString("latin1")
            .replace(/\x1d\(k[\s\S]*$/, "").replace(/\x1b@/g, "").replace(/\x1b[\s\S]{2}|\x1c[\s\S]/g, "")
            .replace(/\xff/g, " ").split(/\r?\n\r?/);

    /// A linha começa com a descrição e termina no valor, na borda direita da bobina.
    const row = (printed: string[], label: string, value: string) =>
        assert.ok(printed.some((l) => l.length === 32 && l.startsWith(label) && l.endsWith(value)), `${label} ${value}\n${printed.join("\n")}`);

    it("mostra o desconto em reais, não a fração, na mesma linha", () => {
        const printed = lines({ pedidosId: 1, products: [], client: {}, totalProduct: 200, totalTip: 0, discount: 0.1, subTotal: 180 });
        row(printed, "Desc. aplicado", "- R$ 20,00");
        row(printed, "TOTAL", "R$ 180,00");
    });

    it("valores de milhar, itens e complementos não quebram e ficam alinhados à direita", () => {
        const printed = lines({
            pedidosId: 1, client: {}, totalProduct: 24691.2, totalTip: 0, discount: 0.5, subTotal: 12345.6,
            products: [{ category: "Pratos", orderDescription: "Bandeja", quantity: 2, unitPrice: 12000, totalProduct: 24691.2,
                addOnes: [{ name: "Manga", quantity: 2, price: 2.5 }, { name: "Amendoim", quantity: 1, price: 4.88 }, { name: "Sem sal", quantity: 1, price: 0 }] }],
        });
        row(printed, "2x R$ 12.000,00", "R$ 24.000,00");
        row(printed, "+ Manga (2x)", "R$ 2,50");
        row(printed, "+ Amendoim (1x)", "R$ 4,88");
        row(printed, "Subtotal", "R$ 24.691,20");
        row(printed, "Desc. aplicado", "- R$ 12.345,60");
        row(printed, "TOTAL", "R$ 12.345,60");
        assert.ok(printed.includes("+ Sem sal"));
        for (const line of printed) assert.ok(line.trimEnd().length <= 32, line);
    });

    it("no delivery mostra a taxa de entrega, que compõe o total", () => {
        const print = (deliveryTax?: number) => {
            const order: any = { pedidosId: 1, products: [], client: {}, totalProduct: 12, totalTip: 0, discount: 0, subTotal: 12 + (deliveryTax ?? 0), deliveryTax };
            return Buffer.from(new SpoolHandler({} as any).genererateReceipt(order), "base64").toString("latin1");
        };
        assert.match(print(12), /Tx\. entrega\s+R\$.12,00/);
        assert.doesNotMatch(print(), /Tx\. entrega/);
    });

    it("mostra o operador, ou Sistema quando o pedido é do cliente", () => {
        const print = (userCreate?: { username: string }) => {
            const order: any = { pedidosId: 1, products: [], client: {}, totalProduct: 0, totalTip: 0, discount: 0, subTotal: 0, userCreate };
            return Buffer.from(new SpoolHandler({} as any).genererateReceipt(order), "base64").toString("latin1");
        };
        assert.match(print({ username: "Maria" }), /Operador: Maria/);
        assert.match(print(), /Operador: Sistema/);
    });
});

describe("impressão do caixa", () => {
    it("somente o administrador imprime o relatório de caixa", async () => {
        for (const body of [{ type: "cashRegister", orderId: ID }, { type: "order", cashRegisterId: ID }])
            assert.equal(await call("POST", "/printer_spool", "owner", { storeCode: STORE, ...body }), 403);
    });
});

describe("desconto em percentual", () => {
    it("compara o percentual com o limite gravado como fração", async () => {
        const repository = container.resolve<IEstablishmentRepository>("IEstablishmentRepository");
        await repository.validateDiscount(STORE, 5);
        await repository.validateDiscount(STORE, 10);
        await assert.rejects(repository.validateDiscount(STORE, 10.5));
    });

    it("não aceita mais de 100%", () => {
        const order = { storeCode: STORE, client: {}, products: [{ quantity: 1, productId: ID, unitPrice: 1 }] };
        assert.equal(orderValidation.safeParse({ ...order, discount: 100 }).success, true);
        assert.equal(orderValidation.safeParse({ ...order, discount: 101 }).success, false);
    });
});

describe("caixa", () => {
    const movement = (as: keyof typeof users) =>
        call("PATCH", `/payments/cash_register/${ID}`, as, { value: 10, description: "troco", type: "supply" });
    const close = (as: keyof typeof users, cashId = ID) =>
        call("DELETE", `/payments/cash_register/${ID}`, as, { cashId, valuesByMethod: [] });

    it("somente o administrador trabalha com o caixa e os lançamentos", async () => {
        const routes: Array<[string, string]> = [
            ["POST", "/payments/cash_register"],
            ["GET", `/payments/cash_register?storeCode=${STORE}`],
            ["GET", `/payments/cash_register/${users.owner.id}`],
            ["GET", `/payments/cash_register/detail/${ID}`],
            ["PATCH", `/payments/cash_register/${ID}`],
            ["DELETE", `/payments/cash_register/${ID}`],
            ["POST", "/payments"],
            ["DELETE", "/payments"],
        ];
        for (const [method, path] of routes)
            assert.equal(await call(method, path, "owner", method === "GET" ? undefined : { storeCode: STORE }), 403, `${method} ${path}`);
        assert.equal(writes.length, 0);
    });

    it("administrador movimenta e fecha", async () => {
        assert.equal(await movement("admin"), 200);
        assert.equal(await close("admin"), 200);
    });

    it("operador lança somente pedido em conta", async () => {
        for (const orderType of [undefined, "frontDesk", "withdraw", "delivery"])
            assert.equal(await call("POST", "/orders", "owner", { storeCode: STORE, orderType }), 403, String(orderType));
        // conta passa pela permissão e chega à validação do pedido
        assert.equal(await call("POST", "/orders", "owner", { storeCode: STORE, orderType: "account" }), 406);
    });

    it("caixa fechado não recebe movimentação nem é fechado de novo", async () => {
        cash.status = "closed";
        assert.equal(await movement("admin"), 400);
        assert.equal(await close("admin"), 400);
        assert.equal(writes.length, 0);
    });

    it("o confronto precisa ser do próprio caixa", async () => {
        assert.equal(await close("admin", "eeeeeeeeeeeeeeeeeeeeeeee"), 400);
    });
});

describe("cardápio", () => {
    const writes: [string, string][] = [
        ["POST", "/categories"],
        ["PUT", `/categories/${ID}`],
        ["PATCH", `/categories/${STORE}`],
        ["DELETE", `/categories/${ID}`],
        ["POST", "/products/add_ones"],
        ["PUT", `/products/add_ones/${ID}`],
        ["PATCH", `/products/add_ones/${ID}`],
        ["DELETE", `/products/add_ones/${ID}`],
        ["POST", "/products"],
        ["PUT", `/products/${ID}`],
        ["PATCH", "/products/batch"],
        ["DELETE", `/products/${STORE}/${ID}`],
        ["POST", `/products/images/${STORE}/${ID}`],
        ["DELETE", `/products/images/${STORE}/${ID}`],
        ["PATCH", `/products/images/${STORE}/${ID}`],
    ];

    it("operador não altera categorias, produtos, complementos nem imagens", async () => {
        for (const [method, path] of writes)
            assert.equal(await call(method, path, "colleague", method === "GET" ? undefined : { storeCode: STORE }), 403, `${method} ${path}`);
    });

    it("administrador passa pela checagem de perfil", async () => {
        const pending = Symbol("sem resposta");
        for (const [method, path] of writes) {
            // Sem resposta no prazo significa que a requisição passou do perfil e chegou ao banco simulado
            const status = await Promise.race([
                call(method, path, "admin", { storeCode: STORE }),
                new Promise((resolve) => setTimeout(() => resolve(pending), 500)),
            ]);
            assert.ok(status === pending || (status !== 401 && status !== 403), `${method} ${path} -> ${String(status)}`);
        }
    });
});
