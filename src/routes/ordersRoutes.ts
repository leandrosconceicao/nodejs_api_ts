import express from "express";
import Endpoints from "../models/Endpoints";
import { queryRequestMiddleware } from "../middlewares/paginationAndFilters";
import OrdersController from "../controllers/orders/ordersController";
import { container } from "tsyringe";
import { PrinterSpoolMiddleware } from "../middlewares/printerSpoolMiddleware";
import { OrdersMiddleware } from '../middlewares/ordersMiddleware';
import cronSecretValidation from "../middlewares/cronSecretValidation";
import { authenticate, adminOnly, optionalAuthenticate } from "../middlewares/auth";
import { sameStore, ownRecords, fromList } from "../middlewares/storeAccess";
import { Users } from "../models/Users";
import { Orders } from "../models/Orders";
import { restrictCustomerOrder, storeOrderChecks } from "../middlewares/orderAccess";
import { anonymousOrderLimit, publicReadLimit } from "../middlewares/rateLimits";


const orderController = container.resolve(OrdersController);
const spoolMiddleware = container.resolve(PrinterSpoolMiddleware);
const orderMiddleware = container.resolve(OrdersMiddleware);

export default express.Router()
    .get(Endpoints.orders, authenticate, sameStore((req) => req.query.storeCode), orderController.findAll, queryRequestMiddleware, orderController.parsedFindAll)
    // Antes de "/:id", que trataria "summary" como um ID
    .get(`${Endpoints.orders}/summary`, authenticate, sameStore((req) => req.query.storeCode), orderController.findAll, orderController.summary)
    .get(`${Endpoints.orders}/:id`, publicReadLimit, optionalAuthenticate, orderController.findOne)
    .post(Endpoints.orders, optionalAuthenticate, anonymousOrderLimit, restrictCustomerOrder, storeOrderChecks, orderController.newOrder, orderMiddleware.addPreparationOrder, orderMiddleware.manageWithDrawMonitor, spoolMiddleware.printerSpoolMiddleware)
    .delete(`${Endpoints.orders}/:id`, adminOnly, ownRecords(Orders, (req) => req.params.id), orderController.cancelOrder, orderMiddleware.removePreparation, orderMiddleware.cancelDeliveryOrder, orderMiddleware.cancelWithdrawOrder, spoolMiddleware.removePrinterSpool)
    .put(`${Endpoints.orders}/set_preparation/:id`, authenticate, ownRecords(Orders, (req) => req.params.id), orderController.setPreparation, orderMiddleware.updateWithDrawMonitor, orderMiddleware.setOrderOnPreparation)
    .put(`${Endpoints.orders}/set_preparation_batch`, authenticate, ownRecords(Orders, (req) => fromList(req.body, "id")), orderController.setPreparationBatch, orderMiddleware.updateWithDrawMonitorBatch, orderMiddleware.setOrdersOnPreparatioBatch)
    .patch(`${Endpoints.orders}/change_seller/:id`, adminOnly, ownRecords(Orders, (req) => req.params.id), ownRecords(Users, (req) => req.body?.userTo), orderController.changeSeller)
    .patch(`${Endpoints.orders}/discount_apply/:id`, adminOnly, ownRecords(Orders, (req) => req.params.id), orderController.applyOrderDiscount)
    .get(`${Endpoints.orders}/delivery_orders/:storeCode`, authenticate, sameStore((req) => req.params.storeCode), orderController.findAllDeliveryOrders)
    .get(`${Endpoints.orders}/delivery_orders/:storeCode/:id`, publicReadLimit, optionalAuthenticate, orderController.findDeliveryOrderById)
    .post(`${Endpoints.orders}/delivery_orders/:storeCode`, anonymousOrderLimit, orderController.requestDeliveryOrders, orderMiddleware.sendDeliveryOrderNotification, orderMiddleware.sendDataToFirebase)
    .patch(`${Endpoints.orders}/delivery_orders/:storeCode/:id`, authenticate, sameStore((req) => req.params.storeCode), ownRecords(Orders, (req) => req.body?.orderId), orderController.updateDeliveryOrder, orderController.sendDataToFirebaseMiddleware, orderMiddleware.manageDeliveryOrder, orderMiddleware.addPreparationOrder, spoolMiddleware.printerSpoolMiddleware)
    .delete(`${Endpoints.orders}/delivery_orders/:storeCode/:id`, adminOnly, sameStore((req) => req.params.storeCode), orderController.cancelDeliveryOrder, orderMiddleware.removePreparation, orderMiddleware.cancelDeliveryOrder, orderMiddleware.cancelWithdrawOrder, spoolMiddleware.removePrinterSpool)
    .delete("/clean_orders_preparation", cronSecretValidation, orderController.checkPreparationOrders)