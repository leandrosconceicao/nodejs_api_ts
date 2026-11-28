import Endpoints from "../models/Endpoints";
import { container } from "tsyringe";
import PrintersController from "../controllers/printers/printersController";
import { Router } from "express";
import { authenticate } from "../middlewares/auth";

const printController = container.resolve(PrintersController);

export default Router()
    .get(`${Endpoints.printers}/:storeCode/search`, authenticate, printController.findAll)
    .get(`${Endpoints.printers}/:id`, authenticate, printController.findOne)
    .post(Endpoints.printers, authenticate, printController.create)
    .delete(`${Endpoints.printers}/:id`, authenticate, printController.delete)
    .put(`${Endpoints.printers}/:mac`, authenticate, printController.update)