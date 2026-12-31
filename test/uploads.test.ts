import "./setup";
import "../src/dependencyInjection";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import CloudService from "../src/utils/cloud/cloudService";
import ProductHandler from "../src/domain/handlers/products/productCreationHandler";
import { imageType } from "../src/utils/imageType";

const bytes = (hex: string) => Buffer.from(hex, "hex");

describe("envio e exclusão de imagem", () => {
    it("reconhece o formato pelo conteúdo", () => {
        const formats = {
            "image/jpeg": "ffd8ffe000104a46",
            "image/png": "89504e470d0a1a0a0000",
            "image/gif": "4749463839610100",
            "image/webp": "524946460000000057454250",
            "image/bmp": "424d3600",
        };
        for (const [type, hex] of Object.entries(formats))
            assert.equal(imageType(bytes(hex)), type);
        assert.equal(imageType(bytes("524946460000000057415645")), undefined); // WAV também começa com RIFF
        assert.equal(imageType(Buffer.alloc(0)), undefined);
    });

    it("recusa o que não é imagem antes de chegar ao armazenamento", async () => {
        const html = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");
        await assert.rejects(
            CloudService.prototype.uploadFile.call({} as any, { path: "loja/products/p/foto.png", data: html }),
            (e: any) => e.response?.status === 400 && /imagem/.test(e.response.message),
        );
    });

    it("exclusão usa só os campos validados", async () => {
        const removed: unknown[] = [];
        const handler = new ProductHandler(
            { removeImage: async (_s: string, _p: string, file: unknown) => removed.push(file) } as any,
            { deleteBucketFile: async () => {} } as any,
        );
        const id = "a".repeat(24);
        await handler.deleteProductImage(id, id, { filename: "a.png", link: "l", thumbnail: false, $where: "1" } as any);
        assert.deepEqual(removed, [{ filename: "a.png", link: "l" }]);
    });
});
