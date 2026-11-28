import express from "express";
import Endpoints from "../models/Endpoints";
import { queryRequestMiddleware } from "../middlewares/paginationAndFilters";
import OrdersController from "../controllers/orders/ordersController";
import { deletePaymment } from "../middlewares/paymentsMiddlewares";
import { container } from "tsyringe";
import { PrinterSpoolMiddleware } from "../middlewares/printerSpoolMiddleware";
import { OrdersMiddleware } from '../middlewares/ordersMiddleware';
import cronSecretValidation from "../middlewares/cronSecretValidation";
import { authenticate, adminOnly } from "../middlewares/auth";


const orderController = container.resolve(OrdersController);
const spoolMiddleware = container.resolve(PrinterSpoolMiddleware);
const orderMiddleware = container.resolve(OrdersMiddleware);

export default express.Router()
    .get(Endpoints.orders, authenticate, orderController.findAll, queryRequestMiddleware, orderController.parsedFindAll)
    .get(`${Endpoints.orders}/:id`, orderController.findOne)
    .post(Endpoints.orders, orderController.newOrder, orderMiddleware.addPreparationOrder, orderMiddleware.manageWithDrawMonitor, spoolMiddleware.printerSpoolMiddleware)
    .delete(`${Endpoints.orders}/:id`, adminOnly, orderController.cancelOrder, deletePaymment, orderMiddleware.removePreparation, orderMiddleware.cancelDeliveryOrder, orderMiddleware.cancelWithdrawOrder, spoolMiddleware.removePrinterSpool)
    .put(`${Endpoints.orders}/set_preparation/:id`, authenticate, orderController.setPreparation, orderMiddleware.updateWithDrawMonitor, orderMiddleware.setOrderOnPreparation)
    .put(`${Endpoints.orders}/set_preparation_batch`, authenticate, orderController.setPreparationBatch, orderMiddleware.updateWithDrawMonitorBatch, orderMiddleware.setOrdersOnPreparatioBatch)
    .patch(`${Endpoints.orders}/change_seller/:id`, adminOnly, orderController.changeSeller)
    .patch(`${Endpoints.orders}/discount_apply/:id`, adminOnly, orderController.applyOrderDiscount)
    .get(`${Endpoints.orders}/delivery_orders/:storeCode`, authenticate, orderController.findAllDeliveryOrders)
    .get(`${Endpoints.orders}/delivery_orders/:storeCode/:id`, orderController.findDeliveryOrderById)
    .post(`${Endpoints.orders}/delivery_orders/:storeCode`, orderController.requestDeliveryOrders, orderMiddleware.sendDeliveryOrderNotification, orderMiddleware.sendDataToFirebase)
    .patch(`${Endpoints.orders}/delivery_orders/:storeCode/:id`, authenticate, orderController.updateDeliveryOrder, orderController.sendDataToFirebaseMiddleware, orderMiddleware.manageDeliveryOrder, orderMiddleware.addPreparationOrder, spoolMiddleware.printerSpoolMiddleware)
    .delete(`${Endpoints.orders}/delivery_orders/:storeCode/:id`, orderController.cancelDeliveryOrder)
    .delete("/clean_orders_preparation", cronSecretValidation, orderController.checkPreparationOrders)