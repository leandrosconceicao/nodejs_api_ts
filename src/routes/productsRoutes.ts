import express from "express";
import ProductController from "../controllers/products/productController";
import AddOneController from "../controllers/products/addOnesController";
import Endpoints from "../models/Endpoints";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import MenuItemsController from "../controllers/products/menuItemsController";
import { container } from "tsyringe";
import { authenticate } from "../middlewares/auth";
import { sameStore, ownRecords, fromList } from "../middlewares/storeAccess";
import { Category } from "../models/Categories";
import { AddOnes } from "../models/products/AddOnes";
import { Products } from "../models/products/Products";

const menuController = container.resolve(MenuItemsController);
const addoneController = container.resolve(AddOneController);
const productController = container.resolve(ProductController);

export default express.Router()
    .get(`${Endpoints.menu_items}/v2/:storeCode`, menuController.getV2)
    .get(`${Endpoints.menu_items}/:storeCode`, menuController.get)
    .get(Endpoints.add_ones, authenticate, sameStore((req) => req.query.storeCode), addoneController.findAll)
    .post(Endpoints.add_ones, authenticate, sameStore((req) => req.body?.storeCode), addoneController.add)
    .put(`${Endpoints.add_ones}/:id`, authenticate, ownRecords(AddOnes, (req) => req.params.id), addoneController.update)
    .patch(`${Endpoints.add_ones}/:id`, authenticate, ownRecords(AddOnes, (req) => req.params.id), addoneController.patch)
    .delete(`${Endpoints.add_ones}/:id`, authenticate, ownRecords(AddOnes, (req) => req.params.id), addoneController.delete)
    .get(Endpoints.products, productController.findAll, paginationAndFilters)
    .get(`${Endpoints.products}/:id`, productController.findOne)
    .post(Endpoints.products, authenticate, sameStore((req) => req.body?.storeCode), ownRecords(Category, (req) => req.body?.category), productController.addProduct)
    .put(`${Endpoints.products}/:id`, authenticate, ownRecords(Products, (req) => req.params.id), sameStore((req) => req.body?.storeCode, { optional: true }), ownRecords(Category, (req) => req.body?.category), productController.update)
    .delete(`${Endpoints.products}/:storeCode/:id`, authenticate, sameStore((req) => req.params.storeCode), productController.deleteProduct)
    .patch(`${Endpoints.products}/batch`, authenticate, ownRecords(Products, (req) => fromList(req.body, "id")), ownRecords(Category, (req) => fromList(req.body, "category")), productController.updateBatch)