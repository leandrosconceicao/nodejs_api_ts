import { container } from 'tsyringe';
import express from "express";
import Endpoints from "../models/Endpoints";
import CategoryController from "../controllers/products/categoriesController";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import { authenticate } from "../middlewares/auth";
const categoryController = container.resolve(CategoryController);

export default express.Router()
    .get(Endpoints.categories, authenticate, categoryController.findAll, paginationAndFilters)
    .get(`${Endpoints.categories}/:id`, authenticate, categoryController.findOne)
    .post(Endpoints.categories, authenticate, categoryController.add)
    .put(`${Endpoints.categories}/:id`, authenticate, categoryController.update)
    .patch(`${Endpoints.categories}/:storeCode`, authenticate, categoryController.updateOrdenation)
    .delete(`${Endpoints.categories}/:id`, authenticate, categoryController.delete)