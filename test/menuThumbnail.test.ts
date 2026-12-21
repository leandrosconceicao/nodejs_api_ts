import "./setup";
import "../src/dependencyInjection";
import { afterEach, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { container } from "tsyringe";
import MongoCategoryRepository from "../src/repository/mongoCategoryRepository";
import MenuItems from "../src/models/MenuItems";
import { AddOnes } from "../src/models/products/AddOnes";

afterEach(() => mock.restoreAll());

it("cardápio: capa marcada, senão a primeira imagem; produto sem imagens não derruba a consulta", async () => {
    const image = (link: string, thumbnail = false) => ({ link, thumbnail });
    mock.method(MenuItems, "aggregate", async () => [{
        nome: "Lanches",
        products: [
            { produto: "com capa", images: [image("a"), image("b", true)] },
            { produto: "capa excluída", images: [image("a"), image("b")] },
            { produto: "sem fotos", images: [] },
            { produto: "antigo" },
        ],
    }]);

    const [category] = await container.resolve(MongoCategoryRepository).getMenuItems(String(new mongoose.Types.ObjectId()));

    assert.deepEqual(Object.fromEntries(category.products!.map((p: any) => [p.produto, p.thumbnail])), {
        "com capa": "b", "capa excluída": "a", "sem fotos": "", "antigo": "",
    });
});

it("cardápio: produtos em ordem alfabética, \"a partir de\" só com obrigatório pago e imagem da categoria sem repetição", async () => {
    mock.method(MenuItems, "aggregate", async () => [{
        nome: "Pizzas",
        image: "base64",
        products: [
            { produto: "Zero 10", preco: 5, addOnes: [{ _id: "gratis", isRequired: true }] },
            { produto: "Zero 2", preco: 5, addOnes: [{ _id: "tamanho", isRequired: false }] },
            { produto: "Água", preco: 3 },
            { produto: "Calabresa", preco: 10, addOnes: [{ _id: "tamanho", isRequired: true }, { _id: "borda", isRequired: true }, { _id: "excluido", isRequired: true }] },
        ],
    }]);
    const find = mock.method(AddOnes, "find", async () => [
        { _id: "tamanho", items: [{ price: 20 }, { price: 12 }] },
        { _id: "borda", items: [{ price: 0 }, { price: 8 }] },
        { _id: "gratis", items: [{ price: 0 }, {}] },
    ]);

    const [category] = await container.resolve(MongoCategoryRepository).getMenuItems(String(new mongoose.Types.ObjectId()));
    const products = category.products as any[];

    assert.deepEqual(products.map((p) => [p.produto, p.startingPrice]), [
        ["Água", undefined], ["Calabresa", 22], ["Zero 2", undefined], ["Zero 10", undefined],
    ]);
    assert.equal(category.image, "base64");
    assert.ok(products.every((p) => !("image" in p.category)));
    assert.equal(find.mock.callCount(), 1);
});
