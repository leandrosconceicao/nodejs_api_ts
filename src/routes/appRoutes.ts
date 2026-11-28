import express from "express";
import validateToken, { TokenController } from "../middlewares/tokenController";
import Endpoints from "../models/Endpoints";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import AppsController from "../controllers/apps/appsController";
import { container } from "tsyringe";

const controller = container.resolve(AppsController);
const tokenController = container.resolve(TokenController);

export default express.Router()
    .get(Endpoints.apps, validateToken, controller.findAll, paginationAndFilters)
    .get(`${Endpoints.apps}/validate_app`, controller.validateVersion)
    .get(`${Endpoints.apps}/:id`, validateToken, controller.findOne)
    .post(Endpoints.apps, tokenController.superUserValidation, controller.add)
    .put(`${Endpoints.apps}/:id`, tokenController.superUserValidation, controller.update)
    .delete(`${Endpoints.apps}/:id`, tokenController.superUserValidation, controller.delete)