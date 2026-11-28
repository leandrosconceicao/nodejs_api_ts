import express from "express";
import Endpoints from "../models/Endpoints";
import PaymentController from "../controllers/payments/paymentController";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import PaymentMethodsController from "../controllers/payments/paymentMethodsControllers";
import { CashRegisterController } from "../controllers/payments/cashRegisterController";
import { container } from "tsyringe";
import { authenticate, adminOnly } from "../middlewares/auth";
import { sameStore, ownRecords } from "../middlewares/storeAccess";
import { Accounts } from "../models/Accounts";
import { Users } from "../models/Users";
import { CashRegister } from "../models/CashRegister";
import { PaymentMethods } from "../models/PaymentMethods";
import { Payments } from "../models/Payments";
import { publicReadLimit } from "../middlewares/rateLimits";

const paymentMethodsCtrl = container.resolve(PaymentMethodsController);
const cashRegisterCtrl = container.resolve(CashRegisterController);

export default express.Router()
    .post(`${Endpoints.payments}/cash_register`, authenticate, sameStore((req) => req.body?.storeCode), cashRegisterCtrl.onNewData)
    .get(`${Endpoints.payments}/cash_register`, authenticate, sameStore((req) => req.query.storeCode), cashRegisterCtrl.onFindAll, paginationAndFilters)
    .get(`${Endpoints.payments}/cash_register/:userId`, authenticate, ownRecords(Users, (req) => req.params.userId), cashRegisterCtrl.getUserCash)
    .get(`${Endpoints.payments}/cash_register/detail/:id`, authenticate, ownRecords(CashRegister, (req) => req.params.id), cashRegisterCtrl.detail)
    .patch(`${Endpoints.payments}/cash_register/:id`, authenticate, ownRecords(CashRegister, (req) => req.params.id), cashRegisterCtrl.onUpdateData)
    .delete(`${Endpoints.payments}/cash_register/:id`, authenticate, ownRecords(CashRegister, (req) => req.params.id), ownRecords(CashRegister, (req) => req.body?.cashId), cashRegisterCtrl.onDeleteData)
    .post(`${Endpoints.payments}/payment_methods`, adminOnly, sameStore((req) => req.body?.storeCode), ownRecords(Users, (req) => req.body?.created_by), paymentMethodsCtrl.onNewData)
    .get(`${Endpoints.payments}/payment_methods`, publicReadLimit, paymentMethodsCtrl.onFindAll)
    .get(`${Endpoints.payments}/payment_methods/:id`, adminOnly, ownRecords(PaymentMethods, (req) => req.params.id), paymentMethodsCtrl.getUserCash)
    .patch(`${Endpoints.payments}/payment_methods/:id`, adminOnly, ownRecords(PaymentMethods, (req) => req.params.id), paymentMethodsCtrl.onUpdateData)
    .delete(`${Endpoints.payments}/payment_methods/:id`, adminOnly, ownRecords(PaymentMethods, (req) => req.params.id), paymentMethodsCtrl.onDeleteData)
    .get(Endpoints.payments, authenticate, sameStore((req) => req.query.storeCode), PaymentController.findAll, paginationAndFilters)
    .get(`${Endpoints.payments}/:storeCode/:accountId`, authenticate, sameStore((req) => req.params.storeCode), PaymentController.findAllByAccount, paginationAndFilters)
    .get(`${Endpoints.payments}/:id`, authenticate, ownRecords(Payments, (req) => req.params.id), PaymentController.findOne)
    .post(Endpoints.payments, authenticate, sameStore((req) => req.body?.storeCode), ownRecords(Users, (req) => req.body?.userCreate), ownRecords(Users, (req) => req.body?.userUpdated), ownRecords(Accounts, (req) => req.body?.accountId), ownRecords(PaymentMethods, (req) => req.body?.method), PaymentController.add)
    .delete(Endpoints.payments, authenticate, ownRecords(Payments, (req) => req.body?.payments), ownRecords(Users, (req) => req.body?.userId), PaymentController.rollBackPayments)

