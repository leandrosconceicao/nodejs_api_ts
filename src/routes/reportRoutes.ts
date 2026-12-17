import express from "express";
import Endpoints from "../models/Endpoints";
import ReportsController from "../controllers/reports/reportsController";
import { adminOnly } from "../middlewares/auth";
import { sameStore, ownRecords } from "../middlewares/storeAccess";
import { Category } from "../models/Categories";
import { Products } from "../models/products/Products";
import { CashRegister } from "../models/CashRegister";

export default express.Router()
    .get(Endpoints.quantSales, adminOnly, sameStore((req) => req.query.storeCode), ReportsController.quantifySales)
    .get(Endpoints.quantSalesByProduct, adminOnly, sameStore((req) => req.query.storeCode), ownRecords(Category, (req) => req.query.category), ownRecords(Products, (req) => req.query.product), ReportsController.quantifySalesByProduct)
    .get(Endpoints.salesByProducts, adminOnly, sameStore((req) => req.query.storeCode), ownRecords(Category, (req) => req.query.category), ReportsController.salesByProducts)
    .get(Endpoints.salesBySellers, adminOnly, sameStore((req) => req.query.storeCode), ReportsController.salesBySellers)
    .get(`${Endpoints.reports}/paymentsByMethods`, adminOnly, sameStore((req) => req.query.storeCode), ReportsController.getPayments)
    .get(`${Endpoints.reports}/paymentsByCashregister/:id`, adminOnly, ownRecords(CashRegister, (req) => req.params.id), ReportsController.getPaymentsByCashregister)
    .get(`${Endpoints.reports}/establishment_analytic/:id`, adminOnly, sameStore((req) => req.params.id), ReportsController.establishmentAnaltic)