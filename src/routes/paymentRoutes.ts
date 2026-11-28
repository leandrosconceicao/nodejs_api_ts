import express from "express";
import Endpoints from "../models/Endpoints";
import PaymentController from "../controllers/payments/paymentController";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import PaymentMethodsController from "../controllers/payments/paymentMethodsControllers";
import { CashRegisterController } from "../controllers/payments/cashRegisterController";
import { container } from "tsyringe";
import { authenticate } from "../middlewares/auth";

const paymentMethodsCtrl = container.resolve(PaymentMethodsController);
const cashRegisterCtrl = container.resolve(CashRegisterController);

export default express.Router()
    .post(`${Endpoints.payments}/cash_register`, authenticate, cashRegisterCtrl.onNewData)
    .get(`${Endpoints.payments}/cash_register`, authenticate, cashRegisterCtrl.onFindAll, paginationAndFilters)
    .get(`${Endpoints.payments}/cash_register/:userId`, authenticate, cashRegisterCtrl.getUserCash)
    .get(`${Endpoints.payments}/cash_register/detail/:id`, authenticate, cashRegisterCtrl.detail)
    .patch(`${Endpoints.payments}/cash_register/:id`, authenticate, cashRegisterCtrl.onUpdateData)
    .delete(`${Endpoints.payments}/cash_register/:id`, authenticate, cashRegisterCtrl.onDeleteData)
    .post(`${Endpoints.payments}/payment_methods`, authenticate, paymentMethodsCtrl.onNewData)
    .get(`${Endpoints.payments}/payment_methods`, paymentMethodsCtrl.onFindAll)
    .get(`${Endpoints.payments}/payment_methods/:id`, authenticate, paymentMethodsCtrl.getUserCash)
    .patch(`${Endpoints.payments}/payment_methods/:id`, authenticate, paymentMethodsCtrl.onUpdateData)
    .delete(`${Endpoints.payments}/payment_methods/:id`, authenticate, paymentMethodsCtrl.onDeleteData)
    .get(Endpoints.payments, authenticate, PaymentController.findAll, paginationAndFilters)
    .get(`${Endpoints.payments}/:storeCode/:accountId`, authenticate, PaymentController.findAllByAccount, paginationAndFilters)
    .get(`${Endpoints.payments}/:id`, authenticate, PaymentController.findOne)
    .post(Endpoints.payments, authenticate, PaymentController.add)
    .delete(Endpoints.payments, authenticate, PaymentController.rollBackPayments)

