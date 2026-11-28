import { Router } from "express";
import Endpoints from "../models/Endpoints";
import multer from "multer";
import { container } from "tsyringe";
import ProductImageController from "../controllers/products/images/productImageController";
import { authenticate } from "../middlewares/auth";
import { sameStore } from "../middlewares/storeAccess";

const upload = multer()

const productImageCtrl = container.resolve(ProductImageController);

export default Router()
    .post(`${Endpoints.product_images}/:storeCode/:productId`, authenticate, sameStore((req) => req.params.storeCode), upload.single("file"), productImageCtrl.add )
    .delete(`${Endpoints.product_images}/:storeCode/:productId`, authenticate, sameStore((req) => req.params.storeCode), productImageCtrl.remove )
    .patch(`${Endpoints.product_images}/:storeCode/:productId`, authenticate, sameStore((req) => req.params.storeCode), productImageCtrl.patch )