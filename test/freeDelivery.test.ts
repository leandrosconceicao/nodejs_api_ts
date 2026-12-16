import "./setup";
import "../src/dependencyInjection";
import { afterEach, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { container } from "tsyringe";
import EstablishmentsController from "../src/controllers/establishments/establishmentController";
import MongoEstablishmentRepository from "../src/repository/mongoEstablishmentRepository";
import { DeliveryDistrict } from "../src/models/DeliveryDistricts";

const id = () => String(new mongoose.Types.ObjectId());

afterEach(() => mock.restoreAll());

it("bairro editado para R$ 0,00 (entrega grátis) é gravado; negativo é recusado", async () => {
    const repository = container.resolve(MongoEstablishmentRepository);
    mock.method(repository as any, "findDeliveryDistrictById", async () => ({ description: "Centro", value: 7, cep: "01001000" }));
    const update = mock.method(DeliveryDistrict, "findOneAndUpdate", async (_: any, data: any) => data);
    const controller = new EstablishmentsController(repository, {} as any);

    const patch = async (body: object) => {
        const req: any = { params: { storeCode: id(), id: id() }, body };
        let error: any;
        await controller.updateDeliveryDistrict(req, {} as any, (e?: any) => { error = e; });
        return { result: req.result, error };
    };

    assert.equal((await patch({ value: 0 })).result.value, 0);
    // Sem o campo, o valor não muda
    assert.equal((await patch({ description: "Norte" })).result.value, 7);
    assert.ok((await patch({ value: -1 })).error);
    assert.equal(update.mock.callCount(), 2);
});
