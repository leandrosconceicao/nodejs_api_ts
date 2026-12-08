import Endpoints from "../models/Endpoints";
import { container } from "tsyringe";
import PrintersController from "../controllers/printers/printersController";
import { Router } from "express";
import { authenticate } from "../middlewares/auth";
import { sameStore, ownRecords } from "../middlewares/storeAccess";
import Printers from "../models/Printers";

const printController = container.resolve(PrintersController);

export default Router()
    .get(`${Endpoints.printers}/:storeCode/search`, authenticate, sameStore((req) => req.params.storeCode), printController.findAll)
    .get(`${Endpoints.printers}/:id`, authenticate, ownRecords(Printers, (req) => req.params.id), printController.findOne)
    .post(Endpoints.printers, authenticate, sameStore((req) => req.body?.storeCode), printController.create)
    .delete(`${Endpoints.printers}/:id`, authenticate, ownRecords(Printers, (req) => req.params.id), printController.delete)
    .put(`${Endpoints.printers}/:mac`, authenticate, printController.update)