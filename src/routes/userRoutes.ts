import 'reflect-metadata';
import express from "express";
import Endpoints from "../models/Endpoints";
import validateToken, { TokenController } from "../middlewares/tokenController";
import {UserController} from "../controllers/users/userController";
import {queryRequestMiddleware} from "../middlewares/paginationAndFilters";
import { container } from "tsyringe";
import adminTokenValidation from '../middlewares/adminTokenValidation';

const userController = container.resolve(UserController);
const tokenController = container.resolve(TokenController);

export default express.Router()
    .get(Endpoints.users, validateToken, userController.findAll, queryRequestMiddleware, userController.parsedFindAll)
    .get(`${Endpoints.users}/:id`,  validateToken, userController.findOne)
    .post(Endpoints.users, tokenController.adminValidation, userController.add)
    .delete(`${Endpoints.users}/:id`, adminTokenValidation, userController.delete)
    .post(Endpoints.authentication, userController.authenticate)
    .patch(`${Endpoints.users}/change_password`, adminTokenValidation, userController.updatePass)
    .patch(`${Endpoints.users}/:id`, tokenController.userValidation, userController.patch)
    .put(`${Endpoints.users}/update_basic_info/:id`, tokenController.userValidation, userController.updateUserData)