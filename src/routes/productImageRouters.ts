import { Router } from "express";
import Endpoints from "../models/Endpoints";
import multer from "multer";
import { container } from "tsyringe";
import ProductImageController from "../controllers/products/images/productImageController";
import { authenticate, adminOnly } from "../middlewares/auth";
import { sameStore } from "../middlewares/storeAccess";

const upload = multer({ limits: { fileSize: 10 * 1024 * 1024, files: 1 } })

const productImageCtrl = container.resolve(ProductImageController);

export default Router()
    .post(`${Endpoints.product_images}/:storeCode/:productId`, adminOnly, sameStore((req) => req.params.storeCode), upload.single("file"), productImageCtrl.add )
    .delete(`${Endpoints.product_images}/:storeCode/:productId`, adminOnly, sameStore((req) => req.params.storeCode), productImageCtrl.remove )
    .patch(`${Endpoints.product_images}/:storeCode/:productId`, adminOnly, sameStore((req) => req.params.storeCode), productImageCtrl.patch )