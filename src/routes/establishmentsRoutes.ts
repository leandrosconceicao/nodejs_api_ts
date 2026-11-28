import {Router} from "express";
import Endpoints from "../models/Endpoints";
import EstablishmentsController from "../controllers/establishments/establishmentController";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import { container } from "tsyringe";
import { authenticate, adminOnly, superUserOnly } from "../middlewares/auth";
import { sameStore } from "../middlewares/storeAccess";
import { publicReadLimit } from "../middlewares/rateLimits";

const establishmentController = container.resolve(EstablishmentsController);

export default Router()
    .get(Endpoints.establishments, authenticate, sameStore((req) => req.query.storeCode, { optional: true }), establishmentController.findAll, paginationAndFilters)
    .get(`${Endpoints.establishments}/:id`, publicReadLimit, establishmentController.findOne)
    .post(Endpoints.establishments, superUserOnly, establishmentController.add)
    .delete(`${Endpoints.establishments}/:id`, superUserOnly, establishmentController.delete)
    .put(`${Endpoints.establishments}/:id`, adminOnly, sameStore((req) => req.params.id), establishmentController.put, establishmentController.sendToFirebase)
    .post(`${Endpoints.establishments}/delivery_district/:storeCode`, adminOnly, sameStore((req) => req.params.storeCode), establishmentController.addDeliveryDistrict, establishmentController.sendDeliveryDistrictEvent)
    .get(`${Endpoints.establishments}/delivery_district/:storeCode`, adminOnly, sameStore((req) => req.params.storeCode), establishmentController.getDeliveryDistricts)
    .patch(`${Endpoints.establishments}/delivery_district/:storeCode/:id`, adminOnly, sameStore((req) => req.params.storeCode), establishmentController.updateDeliveryDistrict, establishmentController.sendDeliveryDistrictEvent)
    .delete(`${Endpoints.establishments}/delivery_district/:storeCode/:id`, adminOnly, sameStore((req) => req.params.storeCode), establishmentController.deleteDeliveryDistrict, establishmentController.sendDeliveryDistrictDeleteEvent)