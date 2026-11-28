import express from "express";
import Endpoints from "../models/Endpoints";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import AppsController from "../controllers/apps/appsController";
import { container } from "tsyringe";
import { authenticate, superUserOnly } from "../middlewares/auth";
import { publicReadLimit } from "../middlewares/rateLimits";

const controller = container.resolve(AppsController);

export default express.Router()
    .get(Endpoints.apps, authenticate, controller.findAll, paginationAndFilters)
    .get(`${Endpoints.apps}/validate_app`, publicReadLimit, controller.validateVersion)
    .get(`${Endpoints.apps}/:id`, authenticate, controller.findOne)
    .post(Endpoints.apps, superUserOnly, controller.add)
    .put(`${Endpoints.apps}/:id`, superUserOnly, controller.update)
    .delete(`${Endpoints.apps}/:id`, superUserOnly, controller.delete)