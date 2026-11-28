import 'reflect-metadata';
import express from "express";
import Endpoints from "../models/Endpoints";
import {UserController} from "../controllers/users/userController";
import {queryRequestMiddleware} from "../middlewares/paginationAndFilters";
import { container } from "tsyringe";
import { authenticate, adminOnly } from "../middlewares/auth";

const userController = container.resolve(UserController);

export default express.Router()
    .get(Endpoints.users, authenticate, userController.findAll, queryRequestMiddleware, userController.parsedFindAll)
    .get(`${Endpoints.users}/:id`,  authenticate, userController.findOne)
    .post(Endpoints.users, adminOnly, userController.add)
    .delete(`${Endpoints.users}/:id`, adminOnly, userController.delete)
    .post(Endpoints.authentication, userController.authenticate)
    .patch(`${Endpoints.users}/change_password`, adminOnly, userController.updatePass)
    .patch(`${Endpoints.users}/:id`, authenticate, userController.patch)
    .put(`${Endpoints.users}/update_basic_info/:id`, authenticate, userController.updateUserData)