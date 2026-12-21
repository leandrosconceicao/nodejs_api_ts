import express from "express";
import Endpoints from "../models/Endpoints";
import AccountsController from "../controllers/accounts/accountsController";
import { queryRequestMiddleware } from "../middlewares/paginationAndFilters";
import { container } from "tsyringe";
import { authenticate } from "../middlewares/auth";
import { sameStore, ownRecords } from "../middlewares/storeAccess";
import { Accounts } from "../models/Accounts";
import { Users } from "../models/Users";

const accountController = container.resolve(AccountsController);

export default express.Router()
    .get(Endpoints.accounts, authenticate, sameStore((req) => req.query.storeCode), accountController.findAll, queryRequestMiddleware, accountController.withOpenTotals)
    .get(`${Endpoints.accounts}/:id`, authenticate, ownRecords(Accounts, (req) => req.params.id), accountController.findOne)
    .get(`${Endpoints.accounts}/v2/:id`, authenticate, ownRecords(Accounts, (req) => req.params.id), accountController.findOne)
    .post(Endpoints.accounts, authenticate, sameStore((req) => req.body?.storeCode), ownRecords(Users, (req) => req.body?.created_by), accountController.addNew)
    .patch(`${Endpoints.accounts}/manage_account_tip/:storeCode/:accountId`, authenticate, sameStore((req) => req.params.storeCode), ownRecords(Accounts, (req) => req.params.accountId), accountController.manageAccountTip)
    .put(`${Endpoints.accounts}/manage_status/:id`, authenticate, ownRecords(Accounts, (req) => req.params.id), accountController.manageStatus)
    .put(`${Endpoints.accounts}/:id`, authenticate, ownRecords(Accounts, (req) => req.params.id), sameStore((req) => req.body?.storeCode, { optional: true }), ownRecords(Users, (req) => req.body?.created_by), accountController.edit)
    .delete(`${Endpoints.accounts}/:id`, authenticate, ownRecords(Accounts, (req) => req.params.id), accountController.del)