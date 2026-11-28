import express from "express";
import Endpoints from "../models/Endpoints";
import ReportsController from "../controllers/reports/reportsController";
import { authenticate } from "../middlewares/auth";

export default express.Router()
    .get(Endpoints.quantSales, authenticate, ReportsController.quantifySales)
    .get(Endpoints.quantSalesByProduct, authenticate, ReportsController.quantifySalesByProduct)
    .get(`${Endpoints.reports}/paymentsByMethods`, authenticate, ReportsController.getPayments)
    .get(`${Endpoints.reports}/paymentsByCashregister/:id`, authenticate, ReportsController.getPaymentsByCashregister)
    .get(`${Endpoints.reports}/establishment_analytic/:id`, authenticate, ReportsController.establishmentAnaltic)