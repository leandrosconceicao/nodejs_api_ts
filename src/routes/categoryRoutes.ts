import { container } from 'tsyringe';
import express from "express";
import Endpoints from "../models/Endpoints";
import CategoryController from "../controllers/products/categoriesController";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import { authenticate } from "../middlewares/auth";
import { sameStore, ownRecords } from "../middlewares/storeAccess";
import { Category } from "../models/Categories";
import { imageBody } from "../middlewares/bodyLimits";
const categoryController = container.resolve(CategoryController);

export default express.Router()
    .get(Endpoints.categories, authenticate, sameStore((req) => req.query.storeCode), categoryController.findAll, paginationAndFilters)
    .get(`${Endpoints.categories}/:id`, authenticate, ownRecords(Category, (req) => req.params.id), categoryController.findOne)
    .post(Endpoints.categories, authenticate, imageBody, sameStore((req) => req.body?.storeCode), categoryController.add)
    .put(`${Endpoints.categories}/:id`, authenticate, imageBody, ownRecords(Category, (req) => req.params.id), categoryController.update)
    .patch(`${Endpoints.categories}/:storeCode`, authenticate, sameStore((req) => req.params.storeCode), categoryController.updateOrdenation)
    .delete(`${Endpoints.categories}/:id`, authenticate, ownRecords(Category, (req) => req.params.id), categoryController.delete)