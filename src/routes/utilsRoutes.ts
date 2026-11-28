import express from "express";
import {container} from "tsyringe";
import { UtilsController } from "../controllers/utils/utilsController";
import Endpoints from "../models/Endpoints";
import { authenticate } from "../middlewares/auth";

const utilController = container.resolve(UtilsController);

export default express.Router()
    .post(`${Endpoints.utils}/qrcode`, authenticate, utilController.generateQrcode)

    