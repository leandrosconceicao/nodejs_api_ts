import express from "express";
import ProductController from "../controllers/products/productController";
import AddOneController from "../controllers/products/addOnesController";
import Endpoints from "../models/Endpoints";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import MenuItemsController from "../controllers/products/menuItemsController";
import { container } from "tsyringe";
import { authenticate } from "../middlewares/auth";

const menuController = container.resolve(MenuItemsController);
const addoneController = container.resolve(AddOneController);
const productController = container.resolve(ProductController);

export default express.Router()
    .get(`${Endpoints.menu_items}/v2/:storeCode`, menuController.getV2)
    .get(`${Endpoints.menu_items}/:storeCode`, menuController.get)
    .get(Endpoints.add_ones, authenticate, addoneController.findAll)
    .post(Endpoints.add_ones, authenticate, addoneController.add)
    .put(`${Endpoints.add_ones}/:id`, authenticate, addoneController.update)
    .patch(`${Endpoints.add_ones}/:id`, authenticate, addoneController.patch)
    .delete(`${Endpoints.add_ones}/:id`, authenticate, addoneController.delete)
    .get(Endpoints.products, productController.findAll, paginationAndFilters)
    .get(`${Endpoints.products}/:id`, productController.findOne)
    .post(Endpoints.products, authenticate, productController.addProduct)
    .put(`${Endpoints.products}/:id`, authenticate, productController.update)
    .delete(`${Endpoints.products}/:storeCode/:id`, authenticate, productController.deleteProduct)
    .patch(`${Endpoints.products}/batch`, authenticate, productController.updateBatch)