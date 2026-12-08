import 'reflect-metadata';
import express from "express";
import Endpoints from "../models/Endpoints";
import {UserController} from "../controllers/users/userController";
import {queryRequestMiddleware} from "../middlewares/paginationAndFilters";
import { container } from "tsyringe";
import { authenticate, authenticateOwnPasswordChange, adminOnly } from "../middlewares/auth";
import { sameStore, ownRecords } from "../middlewares/storeAccess";
import { Users } from "../models/Users";
import { loginLimits } from "../middlewares/rateLimits";

const userController = container.resolve(UserController);

export default express.Router()
    .get(Endpoints.users, authenticate, sameStore((req) => req.query.storeCode, { optional: true }), userController.findAll, queryRequestMiddleware, userController.parsedFindAll)
    .get(`${Endpoints.users}/:id`,  authenticate, ownRecords(Users, (req) => req.params.id), userController.findOne)
    .post(Endpoints.users, adminOnly, userController.add)
    .delete(`${Endpoints.users}/:id`, adminOnly, userController.delete)
    .post(Endpoints.authentication, loginLimits, userController.authenticate)
    .post(Endpoints.firebaseToken, authenticate, userController.firebaseToken)
    .patch(`${Endpoints.users}/change_password`, adminOnly, userController.updatePass)
    .patch(`${Endpoints.users}/:id`, authenticate, userController.patch)
    .put(`${Endpoints.users}/update_basic_info/:id`, authenticateOwnPasswordChange, userController.updateUserData)