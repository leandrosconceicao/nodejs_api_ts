import {Router} from "express";
import Endpoints from "../models/Endpoints";
import EstablishmentsController from "../controllers/establishments/establishmentController";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import { container } from "tsyringe";
import { authenticate, adminOnly, superUserOnly } from "../middlewares/auth";

const establishmentController = container.resolve(EstablishmentsController);

export default Router()
    .get(Endpoints.establishments, authenticate, establishmentController.findAll, paginationAndFilters)
    .get(`${Endpoints.establishments}/:id`, establishmentController.findOne)
    .post(Endpoints.establishments, authenticate, establishmentController.add)
    .delete(`${Endpoints.establishments}/:id`, superUserOnly, establishmentController.delete)
    .put(`${Endpoints.establishments}/:id`, authenticate, establishmentController.put, establishmentController.sendToFirebase)
    .post(`${Endpoints.establishments}/delivery_district/:storeCode`, adminOnly, establishmentController.addDeliveryDistrict, establishmentController.sendDeliveryDistrictEvent)
    .get(`${Endpoints.establishments}/delivery_district/:storeCode`, adminOnly, establishmentController.getDeliveryDistricts)
    .patch(`${Endpoints.establishments}/delivery_district/:storeCode/:id`, adminOnly, establishmentController.updateDeliveryDistrict, establishmentController.sendDeliveryDistrictEvent)
    .delete(`${Endpoints.establishments}/delivery_district/:storeCode/:id`, adminOnly, establishmentController.deleteDeliveryDistrict, establishmentController.sendDeliveryDistrictDeleteEvent)