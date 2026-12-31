import "./setup";
import "../src/dependencyInjection";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { container } from "tsyringe";
import IAccountRepository from "../src/domain/interfaces/IAccountRepository";
import { applyCatalogPrices, assertStorePaymentMethod } from "../src/domain/handlers/orders/orderPricing";
import ProductController from "../src/controllers/products/productController";
import { OrderType } from "../src/models/Orders";
import { z } from "zod";
import IOrderRepository from "../src/domain/interfaces/IOrderRepository";
import IEstablishmentRepository from "../src/domain/interfaces/IEstablishmentRepository";
import { IProductRepository } from "../src/domain/interfaces/IProductRepository";
import PaymentController from "../src/controllers/payments/paymentController";
import PaymentMethodsController from "../src/controllers/payments/paymentMethodsControllers";
import { CashRegisterController } from "../src/controllers/payments/cashRegisterController";
import { Accounts } from "../src/models/Accounts";
import { CashRegister } from "../src/models/CashRegister";
import { Category } from "../src/models/Categories";
import { Establishments } from "../src/models/Establishments";
import { Orders } from "../src/models/Orders";
import { PaymentMethods } from "../src/models/PaymentMethods";
import { Payments } from "../src/models/Payments";
import { Products } from "../src/models/products/Products";
import { Users } from "../src/models/Users";
import { RegexBuilder } from "../src/utils/regexBuilder";
import { establishmentAttributes, establishmentUpdateValidation } from "../src/models/Establishments";
import errorCatcher from "../src/middlewares/errorCatcher";
import { AxiosError } from "axios";
import Headers from "../src/models/Headers";
import { AddOnes } from "../src/models/products/AddOnes";
import Apps from "../src/models/Apps";
import { appUpdateValidation } from "../src/domain/types/IApp";
import { MongoAppRepository } from "../src/repository/mongoAppRepository";
import CloudService from "../src/utils/cloud/cloudService";

describe("busca por nome", () => {
    it("trata o texto literalmente, sem diferenciar maiúsculas", () => {
        assert.ok(RegexBuilder.searchByName("coca").test("Coca-Cola 2L"));
        for (const text of ["(", "[", "a\\", "*", "X-Tudo (duplo) + fritas?", "R$ 5.00 {1|2}^"])
            assert.ok(RegexBuilder.searchByName(text.toLowerCase()).test(`antes ${text} depois`), text);
        assert.ok(!RegexBuilder.searchByName(".*").test("Coca-Cola"));
        assert.ok(!RegexBuilder.searchByName("(a+)+$").test("aaaa"));
    });
});

const url = process.env.MONGO_TEST_URL;
const id = () => new mongoose.Types.ObjectId();
/** Recusa esperada: status e texto que chegam a quem chamou. */
const refusal = (status: number, text: RegExp) => (e: any) => e.response?.status === status && text.test(e.response.message);

describe("pendências da análise (MongoDB)", { skip: url ? false : "defina MONGO_TEST_URL para executar" }, () => {
    const models: mongoose.Model<any>[] = [AddOnes, Accounts, CashRegister, Category, Establishments, Orders, PaymentMethods, Payments, Products, Users];

    before(async () => {
        await mongoose.connect(url!, { dbName: "api_analysis_test" });
        for (const model of models) await model.init();
    });

    after(async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    beforeEach(async () => {
        for (const model of models) await model.deleteMany({});
    });

    const orders = () => container.resolve<IOrderRepository>("IOrderRepository");
    const accounts = () => container.resolve<IAccountRepository>("IAccountRepository");
    const products = [{ productId: id(), quantity: 1, unitPrice: 10 }];
    const newOrder = (extra: object = {}) => Orders.create({ storeCode: id(), orderType: "account", products, ...extra });
    const saved = async (orderId: unknown) => (await Orders.findById(orderId).lean())!;

    it("produto novo guarda se precisa de preparo", async () => {
        const store = id();
        const category = await Category.create({ nome: "Lanches", storeCode: store });
        const repo = container.resolve<IProductRepository>("IProductRepository");
        for (const preparacao of [true, false]) {
            const product = await repo.add({ produto: "X", storeCode: store, category: category._id, preparacao } as any);
            assert.equal((await Products.findById(product._id).lean() as any).preparacao, preparacao);
            await repo.update(String(product._id), { preparacao: !preparacao } as any);
            assert.equal((await repo.findOne(String(product._id)) as any).preparacao, !preparacao);
        }
    });

    it("pedido cancelado não muda ao marcar o preparo", async () => {
        const order = await newOrder({ status: "cancelled" });
        for (const ready of [true, false]) {
            await assert.rejects(orders().setPreparation(String(order._id), String(id()), ready), refusal(400, /cancelado/));
            await assert.rejects(orders().setPreparationBatch(String(id()), [{ id: String(order._id), isReady: ready }]), refusal(400, /cancelado/));
        }
        assert.equal((await saved(order._id)).status, "cancelled");
    });

    it("no lote, o cancelado é ignorado e os demais são atualizados", async () => {
        const [open, cancelled] = [await newOrder(), await newOrder({ status: "cancelled" })];
        const changed = await orders().setPreparationBatch(String(id()), [cancelled, open].map((o) => ({ id: String(o._id), isReady: true })));
        assert.deepEqual(changed.map((e) => [String(e.order!._id), e.isReady]), [[String(open._id), true]]);
        assert.equal((await saved(open._id)).status, "finished");
        assert.equal((await saved(cancelled._id)).status, "cancelled");
    });

    it("pedido em aberto continua podendo ser concluído e reaberto; inexistente é 'não localizado'", async () => {
        const order = await newOrder();
        assert.equal((await orders().setPreparation(String(order._id), String(id()), true)).status, "finished");
        assert.equal((await orders().setPreparation(String(order._id), String(id()), false)).status, "pending");
        await assert.rejects(orders().setPreparation(String(id()), String(id()), true), refusal(404, /não localizado/));
    });

    it("conta excluída não recebe pedido nem pagamento", async () => {
        const account = await Accounts.create({ description: "Mesa 1", storeCode: id(), created_by: id() });
        const accountId = String(account._id);
        assert.equal(await accounts().accountIsOpen(accountId), true);
        await accounts().delete(accountId);
        assert.equal(await accounts().accountIsOpen(accountId), false);
        await assert.rejects(PaymentController.savePayment({
            accountId, storeCode: String(id()), cashRegisterId: String(id()), userCreate: String(id()), method: String(id()), total: 5,
        }), refusal(404, /Conta não localizada/));
        assert.equal(await Payments.countDocuments(), 0);
    });

    it("conta fechada ou inexistente não está aberta", async () => {
        const closed = await Accounts.create({ description: "Mesa 2", storeCode: id(), created_by: id(), status: "closed" });
        assert.equal(await accounts().accountIsOpen(String(closed._id)), false);
        assert.equal(await accounts().accountIsOpen(String(id())), false);
    });

    it("desconto registra quem aplicou, mesmo depois de outra alteração", async () => {
        const store = await Establishments.create({ name: "Loja", ownerId: "1" } as any);
        const order = await newOrder({ storeCode: store._id });
        const [who, cook] = [String(id()), String(id())];
        await orders().applyDiscount(String(order._id), 10, who);
        let doc: any = await saved(order._id);
        assert.deepEqual([doc.discount, String(doc.discountBy), String(doc.updated_by)], [0.1, who, who]);
        await orders().setPreparation(String(order._id), cook, true);
        doc = await saved(order._id);
        assert.deepEqual([String(doc.discountBy), String(doc.updated_by)], [who, cook]);
    });

    it("extrato da conta traz a forma de pagamento e o código do pagamento", async () => {
        const store = id();
        const account = await Accounts.create({ description: "Mesa", storeCode: store, created_by: id() });
        const method = await PaymentMethods.create({ description: "Pix", storeCode: store, created_by: id() } as any);
        const payment = await Payments.create({ storeCode: store, accountId: account._id, method: method._id, total: 5 } as any);
        const [line] = (await accounts().findOne(String(account._id))).payments;
        assert.deepEqual([String(line._id), String(line.method), line.description, line.total], [String(payment._id), String(method._id), "Pix", 5]);
    });

    it("forma de pagamento desativada não entra em pedido nem em recebimento", async () => {
        const store = id();
        const account = await Accounts.create({ description: "Mesa", storeCode: store, created_by: id() });
        const method = await PaymentMethods.create({ description: "Vale", storeCode: store, created_by: id() } as any);
        const pay = () => PaymentController.savePayment({ accountId: String(account._id), storeCode: String(store), method: String(method._id), total: 5 });
        const check = () => assertStorePaymentMethod(String(store), method._id);

        await pay();
        await check();
        await PaymentMethods.updateOne({ _id: method._id }, { enabled: false });
        await assert.rejects(pay(), refusal(400, /desativada/));
        await assert.rejects(check(), refusal(400, /desativada/));
        assert.equal(await Payments.countDocuments(), 1);

        // Cadastro antigo, sem o campo, continua valendo
        await PaymentMethods.collection.updateOne({ _id: method._id }, { $unset: { enabled: 1 } });
        await check();
    });

    it("pagamento lançado fica em nome de quem está logado, não de quem o corpo diz", async () => {
        const store = id(), me = id(), other = id();
        const account = await Accounts.create({ description: "Mesa", storeCode: store, created_by: me });
        const method = await PaymentMethods.create({ description: "Pix", storeCode: store, created_by: me } as any);
        await CashRegister.create({ storeCode: store, created_by: me } as any);
        await CashRegister.create({ storeCode: store, created_by: other } as any);
        let failure: any;
        const res: any = { status: () => res, json: () => {} };
        const body = { accountId: String(account._id), storeCode: String(store), method: String(method._id), total: 5, userCreate: String(other), userUpdated: String(other) };
        await PaymentController.add({ body, autenticatedUser: { id: String(me) } } as any, res, (e: unknown) => { failure = e; });
        assert.ifError(failure);
        const saved: any = await Payments.findOne().lean();
        const mine: any = await CashRegister.findOne({ created_by: me }).lean();
        assert.deepEqual([String(saved.userCreate), String(saved.userUpdated), String(saved.cashRegisterId)], [String(me), String(me), String(mine._id)]);
    });

    it("loja excluída não atende: sem dados da loja e sem pedido novo", async () => {
        const store = await Establishments.create({ name: "Loja", ownerId: "12345678901" } as any);
        const repo = container.resolve<any>("IEstablishmentRepository");
        assert.equal((await repo.findOne(String(store._id))).name, "Loja");
        assert.equal((await repo.findOne(String(store._id).slice(0, 6))).name, "Loja");

        await Establishments.updateOne({ _id: store._id }, { deleted: true });
        await assert.rejects(repo.findOne(String(store._id)), refusal(404, /não localizado/));
        await assert.rejects(repo.findOne(String(store._id).slice(0, 6)), refusal(404, /não localizado/));
        await assert.rejects(applyCatalogPrices(String(store._id), [], OrderType.account), refusal(400, /não localizado/));
    });

    it("lista pública de produtos exige a loja", async () => {
        const store = id();
        await Products.create({ produto: "Coxinha", preco: 5, storeCode: store, category: id() } as any);
        await Products.create({ produto: "Pastel", preco: 6, storeCode: id(), category: id() } as any);
        const controller = container.resolve(ProductController);
        const list = async (query: object) => {
            const req: any = { query, headers: {} };
            let failure: any;
            await controller.findAll(req, {} as any, (e?: unknown) => { failure = e; });
            return failure ?? (await req.result).map((p: any) => p.produto);
        };
        assert.ok((await list({})) instanceof z.ZodError);
        assert.deepEqual(await list({ storeCode: String(store) }), ["Coxinha"]);
    });

    it("registro do app gestor não é excluído nem renomeado; os outros sim", async () => {
        await Apps.deleteMany({});
        const repo = new MongoAppRepository();
        const gestor: any = await Apps.create({ appsName: "gestor", version: "2.8.0" });
        const other: any = await Apps.create({ appsName: "outro", version: "1.0.0" });

        await assert.rejects(repo.delete(String(gestor._id)), refusal(400, /excluído/));
        await assert.rejects(repo.update(String(gestor._id), { appsName: "gestor2" }), refusal(400, /renomeado/));
        assert.equal((await repo.update(String(gestor._id), { appsName: "Gestor", version: "2.8.1" })).version, "2.8.1");
        await repo.delete(String(other._id));
        assert.equal(await Apps.countDocuments(), 1);

        for (const version of ["28.1", "2.8", "v2.8.1", "2.8.1+34"])
            assert.equal(appUpdateValidation.safeParse({ version }).success, false, version);
        assert.equal(appUpdateValidation.safeParse({ version: "2.8.1" }).success, true);
    });

    /** Consultas feitas ao banco durante a ação. */
    const queries = async (action: () => Promise<unknown>) => {
        let total = 0;
        mongoose.set("debug", () => { total++; });
        try { await action(); } finally { mongoose.set("debug", false); }
        return total;
    };
    const catalog = async (store: mongoose.Types.ObjectId, size: number) => {
        const category = await Category.create({ nome: "Lanches", storeCode: store } as any);
        const addOns = await AddOnes.create(["Molho", "Queijo"].map((name) => ({ _id: String(id()), name, storeCode: store, type: "range", items: [] })) as any) as any[];
        const list = [];
        for (let i = 0; i < size; i++)
            list.push(await Products.create({ produto: `P${i}`, preco: 5, descricao: "D", storeCode: store, category: category._id,
                addOnes: [{ _id: addOns[1]._id }, { _id: addOns[0]._id }], images: [{ filename: "f", link: `l${i}`, thumbnail: true }] } as any) as any);
        return { category, addOns, list };
    };

    it("criar e abrir pedido fazem o mesmo número de consultas com 1 ou 5 produtos", async () => {
        const store = id();
        const { list } = await catalog(store, 5);
        const items = (n: number) => list.slice(0, n).map((p) => ({ productId: p._id, productName: p.produto, quantity: 1, unitPrice: 5 }));
        const repo = container.resolve<IProductRepository>("IProductRepository");
        const validate = (n: number) => () => repo.validateProducts(String(store), items(n) as any);
        const one = await newOrder({ storeCode: store, products: items(1) });
        const five = await newOrder({ storeCode: store, products: items(5) });

        assert.equal(await queries(validate(1)), 1);
        assert.equal(await queries(validate(5)), 1);
        assert.equal(await queries(() => orders().findOne(String(five._id))), await queries(() => orders().findOne(String(one._id))));
        const opened: any = await orders().findOne(String(five._id));
        assert.deepEqual(opened.products.map((p: any) => p.thumbnail), ["l0", "l1", "l2", "l3", "l4"]);

        // Repetido vale; o indisponível aparece pelo nome, na ordem do pedido
        await repo.validateProducts(String(store), [...items(2), ...items(2)] as any);
        await Products.updateOne({ _id: list[1]._id }, { isActive: false });
        await assert.rejects(repo.validateProducts(String(store), items(5) as any), refusal(400, /\(P1\)/));
        await assert.rejects(repo.validateProducts(String(id()), items(1) as any), refusal(400, /\(P0\)/));
    });

    it("produto traz os adicionais na ordem, com uma consulta só", async () => {
        const { list, addOns } = await catalog(id(), 1);
        const repo = container.resolve<IProductRepository>("IProductRepository");
        let product: any;
        const total = await queries(async () => { product = await repo.findOne(String(list[0]._id)); });
        assert.equal(total, 3); // produto, categoria e adicionais
        assert.deepEqual(product.addOnes.map((e: any) => e.name), [addOns[1].name, addOns[0].name]);
    });

    it("alteração em lote grava tudo ou nada e não apaga o que não foi enviado", async () => {
        const { list, category } = await catalog(id(), 2);
        const repo = container.resolve<IProductRepository>("IProductRepository");
        const change = (p: any, preco: number) => ({ id: String(p._id), isActive: true, preco, produto: p.produto, descricao: undefined, category: undefined });
        const saved = async () => (await Products.find().sort({ produto: 1 }).lean()) as any[];

        await assert.rejects(repo.batchUpdate([change(list[0], 9), { ...change(list[1], 9), id: String(id()) }] as any), refusal(404, /Produto/));
        await assert.rejects(repo.batchUpdate([change(list[0], 9), { ...change(list[1], 9), category: String(id()) }] as any), refusal(404, /Categoria/));
        assert.deepEqual((await saved()).map((p) => p.preco), [5, 5]);

        await repo.batchUpdate([change(list[0], 9), change(list[1], 8)] as any);
        const after = await saved();
        assert.deepEqual(after.map((p) => [p.preco, p.descricao, String(p.category)]), [[9, "D", String(category._id)], [8, "D", String(category._id)]]);
        assert.equal(after[0].addOnes.length, 2);

        // Trocar a categoria grava como ObjectId (texto sumiria dos filtros) e marca a alteração
        const other: any = await Category.create({ nome: "Bebidas", storeCode: list[0].storeCode } as any);
        await repo.batchUpdate([{ ...change(list[0], 9), category: String(other._id) }] as any);
        const raw: any = await Products.collection.findOne({ _id: list[0]._id });
        assert.ok(raw.category instanceof mongoose.mongo.ObjectId);
        assert.equal(String(raw.category), String(other._id));
        assert.ok(raw.updatedAt > after[0].updatedAt);
    });

    it("respostas não levam a chave Pix, o Telegram nem os dados do atendente", async () => {
        const store = await Establishments.create({ name: "Loja", ownerId: "OWNER-DOC", pixKey: "PIX-KEY", telegramChatId: "TELEGRAM-ID" } as any);
        const user = await Users.create({ email: "ANA-EMAIL", pass: "PASS-HASH", username: "Ana", storeCode: store._id, token: "FCM-TOKEN" } as any);
        const account = await Accounts.create({ description: "Mesa", storeCode: store._id, created_by: user._id });
        const method = await PaymentMethods.create({ description: "Pix", storeCode: store._id, created_by: user._id } as any);
        const cash = await CashRegister.create({ storeCode: store._id, created_by: user._id } as any);
        const order = await newOrder({ storeCode: store._id, createdBy: user._id, accountId: account._id });
        const payment = await Payments.create({ storeCode: store._id, method: method._id, total: 5, cashRegisterId: cash._id, userCreate: user._id } as any);

        const call = async (action: Function, params: object) => {
            let body: any, failure: any;
            const res: any = { status: () => res, json: (value: any) => { body = value; } };
            await action({ params, query: {} }, res, (e: unknown) => { failure = e; });
            assert.ifError(failure);
            return body;
        };
        const cashes = new CashRegisterController(), methods = new PaymentMethodsController();
        const list: any = { params: {}, query: { storeCode: String(store._id) } };
        await cashes.onFindAll(list, {} as any, (e?: unknown) => assert.ifError(e));

        const answers: Record<string, any> = {
            pedido: await orders().findOne(String(order._id)),
            preparo: await orders().setPreparation(String(order._id), String(user._id), true),
            lote: await orders().setPreparationBatch(String(user._id), [{ id: String(order._id), isReady: true }]),
            "pedidos da conta": await orders().getOrdersFromAccount(String(account._id)),
            contas: await accounts().findAll({ storeCode: store._id }),
            pagamento: await call(PaymentController.findOne, { id: String(payment._id) }),
            "forma de pagamento": await call(methods.getUserCash, { id: String(method._id) }),
            caixa: await call(cashes.detail, { id: String(cash._id) }),
            caixas: await list.result,
        };
        for (const [name, answer] of Object.entries(answers)) {
            const text = JSON.stringify(answer);
            assert.match(text, /"username":"Ana"/, name);
            assert.doesNotMatch(text, /OWNER-DOC|PIX-KEY|TELEGRAM-ID|ANA-EMAIL|PASS-HASH|FCM-TOKEN/, name);
        }
        assert.equal((answers.pedido as any).storeCodeDetail.name, "Loja");
    });
});

describe("código curto da loja", { skip: url ? false : "defina MONGO_TEST_URL para executar" }, () => {
    before(() => mongoose.connect(url!, { dbName: "store_code_test" }));
    after(async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    it("acha a loja pelo início do id, sem tratar o texto como regex", async () => {
        const stores = () => container.resolve<IEstablishmentRepository>("IEstablishmentRepository");
        const create = (_id: string, extra: object = {}) => Establishments.create({ _id, name: _id, ownerId: "1", ...extra } as any);
        await create("aaaaaa000000000000000001");
        await create("abcdef000000000000000001");
        await create("bbbbbb000000000000000001", { deleted: true });

        for (const code of ["abcdef", "ABCDEF", "abcdef000000000000000001"])
            assert.equal((await stores().findOne(code)).name, "abcdef000000000000000001", code);

        for (const code of ["......", "abcde.", "abcdeg", "bbbbbb", "cccccc"])
            await assert.rejects(stores().findOne(code), refusal(404, /não localizado/), code);
    });
});

describe("gorjeta da loja", () => {
    it("recusa valor negativo no cadastro e na alteração", () => {
        assert.equal(establishmentUpdateValidation.safeParse({ tipValue: -0.1 }).success, false);
        assert.equal(establishmentUpdateValidation.safeParse({ tipValue: 0.1 }).success, true);
        assert.equal(establishmentUpdateValidation.safeParse({ tipValue: 0 }).success, true);
        assert.equal(establishmentAttributes.shape.tipValue.safeParse(-1).success, false);
    });
});

describe("tratamento de erros", () => {
    it("falha de rede sem resposta vira erro do servidor em vez de quebrar o tratamento", () => {
        let status = 0;
        const res: any = { status: (s: number) => { status = s; return res; }, json: () => {} };
        errorCatcher(new AxiosError("timeout", "ECONNABORTED"), { ip: "", get: () => "" } as any, res, () => {});
        assert.equal(status, 500);
        const answered = new AxiosError("x", "ERR_BAD_REQUEST", undefined, undefined, { status: 400, data: { mensagem: "CEP inválido" } } as any);
        errorCatcher(answered, {} as any, res, () => {});
        assert.equal(status, 400);
    });
});

describe("fila de impressão sem a impressora removida", () => {
    const a = { address: "AA" }, b = { address: "BB" };
    const queue = {
        k1: { type: "order", orderId: "1", printers: [a, b] },
        k2: { type: "order", orderId: "2", printers: [a] },
        k3: { type: "receipt", orderId: "3", printers: { 1: a } },
    };

    it("removida: sai de todos os itens e o item sem impressora sai da fila", () => {
        assert.deepEqual(CloudService.withoutPrinter(queue, "AA", []), { k1: { ...queue.k1, printers: [b] } });
    });

    it("fila desligada: sai só dos itens daquele tipo", () => {
        assert.deepEqual(CloudService.withoutPrinter(queue, "AA", ["receipt"]), { k1: { ...queue.k1, printers: [b] }, k3: queue.k3 });
    });

    it("outra impressora e fila vazia ficam como estão", () => {
        assert.deepEqual(CloudService.withoutPrinter(queue, "CC", []), queue);
        assert.equal(CloudService.withoutPrinter(null, "AA", []), null);
    });
});

describe("limite de página", () => {
    const page = (limit?: string, offset?: string) => new Headers({ limit, offset }).getPagination();

    it("sem offset a lista vem inteira", () => {
        assert.deepEqual(page("10"), { offset: 0, limit: Infinity });
    });

    it("com offset, o limite fica entre 1 e 500 e a página não é negativa", () => {
        assert.deepEqual(page("100", "2"), { offset: 200, limit: 100 });
        assert.deepEqual(page("9999", "1"), { offset: 500, limit: 500 });
        assert.deepEqual(page("-5", "-3"), { offset: 0, limit: 1 });
        assert.deepEqual(page(undefined, "0"), { offset: 0, limit: 100 });
    });
});
