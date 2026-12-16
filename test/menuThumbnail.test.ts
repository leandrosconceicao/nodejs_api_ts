import "./setup";
import "../src/dependencyInjection";
import { afterEach, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { container } from "tsyringe";
import MongoCategoryRepository from "../src/repository/mongoCategoryRepository";
import MenuItems from "../src/models/MenuItems";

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

    assert.deepEqual(category.products?.map((p: any) => p.thumbnail), ["b", "a", "", ""]);
});
