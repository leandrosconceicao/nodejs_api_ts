import express from "express";
import Endpoints from "../models/Endpoints";
import AccountsController from "../controllers/accounts/accountsController";
import paginationAndFilters from "../middlewares/paginationAndFilters";
import { container } from "tsyringe";
import { authenticate } from "../middlewares/auth";

const accountController = container.resolve(AccountsController);

export default express.Router()
    .get(Endpoints.accounts, authenticate, accountController.findAll, paginationAndFilters)
    .get(`${Endpoints.accounts}/:id`, authenticate, accountController.findOne)
    .get(`${Endpoints.accounts}/v2/:id`, authenticate, accountController.findOne)
    .post(Endpoints.accounts, authenticate, accountController.addNew)
    .patch(`${Endpoints.accounts}/manage_account_tip/:storeCode/:accountId`, authenticate, accountController.manageAccountTip)
    .put(`${Endpoints.accounts}/manage_status/:id`, authenticate, accountController.manageStatus)
    .put(`${Endpoints.accounts}/:id`, authenticate, accountController.edit)
    .delete(`${Endpoints.accounts}/:id`, authenticate, accountController.del)