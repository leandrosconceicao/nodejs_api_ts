import express from "express";
import Endpoints from "../models/Endpoints";
import ReportsController from "../controllers/reports/reportsController";
import { authenticate } from "../middlewares/auth";
import { sameStore, ownRecords } from "../middlewares/storeAccess";
import { Category } from "../models/Categories";
import { Products } from "../models/products/Products";
import { CashRegister } from "../models/CashRegister";

export default express.Router()
    .get(Endpoints.quantSales, authenticate, sameStore((req) => req.query.storeCode), ReportsController.quantifySales)
    .get(Endpoints.quantSalesByProduct, authenticate, sameStore((req) => req.query.storeCode), ownRecords(Category, (req) => req.query.category), ownRecords(Products, (req) => req.query.product), ReportsController.quantifySalesByProduct)
    .get(`${Endpoints.reports}/paymentsByMethods`, authenticate, sameStore((req) => req.query.storeCode), ReportsController.getPayments)
    .get(`${Endpoints.reports}/paymentsByCashregister/:id`, authenticate, ownRecords(CashRegister, (req) => req.params.id), ReportsController.getPaymentsByCashregister)
    .get(`${Endpoints.reports}/establishment_analytic/:id`, authenticate, sameStore((req) => req.params.id), ReportsController.establishmentAnaltic)