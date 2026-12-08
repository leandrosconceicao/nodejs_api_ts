import express from "express";
import PrintSpoolController from "../controllers/print_spool/printSpoolController";
import Endpoints from "../models/Endpoints";
import { container } from "tsyringe";
import { PrinterSpoolMiddleware } from "../middlewares/printerSpoolMiddleware";
import { adminWhen, authenticate } from "../middlewares/auth";
import { sameStore, ownRecords } from "../middlewares/storeAccess";
import { Accounts } from "../models/Accounts";
import { CashRegister } from "../models/CashRegister";
import { Orders } from "../models/Orders";
import { DeliveryOrders } from "../models/orders/delivery_orders";
import { SpoolType } from "../domain/types/IPrinterSpool";

const spoolController = container.resolve(PrintSpoolController);
const spoolMiddleware = container.resolve(PrinterSpoolMiddleware);

const cashReportOnlyForAdmin = adminWhen((req) =>
    req.body?.type === SpoolType.cashRegister || !!req.body?.cashRegisterId);

export default express.Router()
    .get(`${Endpoints.printerSpool}/:storeCode`, authenticate, sameStore((req) => req.params.storeCode), spoolController.get, spoolMiddleware.fetchSpool)
    .post(`${Endpoints.printerSpool}`, authenticate, cashReportOnlyForAdmin, sameStore((req) => req.body?.storeCode), ownRecords(Orders, (req) => req.body?.orderId), ownRecords(Accounts, (req) => req.body?.accountId), ownRecords(CashRegister, (req) => req.body?.cashRegisterId), ownRecords(DeliveryOrders, (req) => req.body?.deliveryId), spoolController.add, spoolMiddleware.spoolManagement)
    .delete(`${Endpoints.printerSpool}/:storeCode/:id`, authenticate, sameStore((req) => req.params.storeCode), spoolController.delete);