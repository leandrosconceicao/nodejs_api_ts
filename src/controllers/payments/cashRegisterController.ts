import { Request, Response, NextFunction } from "express";
import BaseController from "../base/baseController";
import {CashRegister, cashRegisterCreationValidation, cashRegisterValidationOptional, ICashRegister } from "../../models/CashRegister";
import {CASH_MOVEMENT_VALIDATION, CashRegisterMovements} from "../../models/CashRegisterMovement";
import ApiResponse from "../../models/base/ApiResponse";
import { idValidation } from "../../utils/defaultValidations";
import z from 'zod';
import NotFoundError from "../../models/errors/NotFound";
import mongoose from "mongoose";
import CashRegisterError from "../../models/errors/CashRegisterError";
import PaymentController from "./paymentController";
import { CASH_REGISTER_COMPARE_VALIDATION, CashRegisterCompare } from "../../models/CashRegisterCompare";
import { PaymentMethods } from "../../models/PaymentMethods";
import { IPrinterSpool, SpoolType } from "../../domain/types/IPrinterSpool";
import { inTransaction } from "../../utils/transaction";
import { formatMoney, toCents } from "../../utils/formatMoney";
var ObjectId = mongoose.Types.ObjectId;

class CashRegisterController implements BaseController {

    async onNewData(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const rawData = cashRegisterCreationValidation.parse(req.body);
            const userId: string = req.autenticatedUser!.id;
            rawData.created_by = userId;
            const cash = await getOpenCashRegister(userId);
            if (cash) {
                throw new CashRegisterError("Usuário já possui caixa em aberto")   
            }
            const data = new CashRegister(rawData);
            await data.save();
            return ApiResponse.success(data, 201).send(res)
        } catch (e) {
            // Índice único: outra requisição abriu o caixa entre a consulta e a gravação
            next((e as any).code === 11000 ? new CashRegisterError("Usuário já possui caixa em aberto") : e);
        }
    }
    async onFindAll(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const query = cashRegisterValidationOptional.parse(req.query);
            query.deleted = {
                $eq: null
            }
            req.result = CashRegister.find(query)
                .populate("userDetail", ["-establishments", "-pass"])
            next();
        } catch (e) {
            next(e);
        }
    }
    async getUserCash(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = idValidation.parse(req.params.userId);
            const data = await CashRegister.findOne({
                created_by: new ObjectId(id),
                status: "open"
            })
            // .populate("openValues.paymentMethodDetail")
            .populate("suppliersAndWithdraws")
            .populate("cashRegisterCompare")
            if (!data) {
                throw new NotFoundError("Usuário não possui caixa em aberto");
            }
            data.paymentsByMethod = await PaymentController.getPayments({
                cashRegisterId: data._id
            })
            data.cashBalance = await getCashBalance(data);
            return ApiResponse.success(data).send(res);
        } catch (e) {
            next(e);
        }
    }

    async detail(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = idValidation.parse(req.params.id);
            const data = await CashRegister.findById<ICashRegister>(id)
            .populate("userDetail", ["-establishments", "-pass"])
            .populate("suppliersAndWithdraws")
            .populate("cashRegisterCompare")
            .populate({
                path: "cashRegisterCompare",
                populate: {
                    path: "valuesByMethod.methodData",
                    model: "paymentMethods",
                    select: "description isCash"
                }
            })
            if (!data) {
                throw new NotFoundError("Usuário não possui caixa em aberto");
            }
            data.paymentsByMethod = await PaymentController.getPayments({
                cashRegisterId: data._id
            })
            data.cashBalance = await getCashBalance(data);
            return ApiResponse.success(data).send(res);
        } catch (e) {
            next(e);
        }
    }
    async onDeleteData(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = idValidation.parse(req.params.id);
            const { cashCounted, ...compareData } = CASH_REGISTER_COMPARE_VALIDATION.parse(req.body);

            if (compareData.cashId !== id) {
                throw new CashRegisterError("O confronto informado não pertence a este caixa");
            }

            await findCashRegister(id);

            // O fechamento e o confronto são gravados juntos
            const process = await inTransaction(async (session) => {
                // O filtro por status impede fechar o mesmo caixa duas vezes
                const closed = await CashRegister.findOneAndUpdate({
                    _id: id,
                    status: "open",
                }, {
                    status: "closed",
                    closedAt: new Date(),
                }, { session });

                if (!closed) {
                    throw new CashRegisterError("Caixa já está fechado");
                }

                if (cashCounted)
                    compareData.valuesByMethod = await withExpected(closed, compareData.valuesByMethod, session);

                await new CashRegisterCompare(compareData).save({ session });

                return closed;
            });
            req.result = <IPrinterSpool>{
                type: SpoolType.cashRegister,
                storeCode: process.storeCode,
                cashRegisterId: process._id,
                reprint: false,
                createdAt: new Date().toISOString()
            }
            return ApiResponse.success().send(res);
        } catch (e) {
            next(e);
        }
    }
    async onUpdateData(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = idValidation.parse(req.params.id);
            req.body.cashRegisterId = id;
            const data = CASH_MOVEMENT_VALIDATION.parse(req.body);

            const cash = await findCashRegister(id);

            if (cash.status !== "open") {
                throw new CashRegisterError("Não é possível inserir movimentação, caixa não está aberto.");
            }

            // Movimentação e conferência do saldo são feitas juntas
            const process = await inTransaction(async (session) => {
                const locked = await CashRegister.findOneAndUpdate(
                    { _id: id, status: "open" },
                    { $inc: { movementSeq: 1 } },
                    { session, new: true, select: "+movementSeq openValue" },
                );
                if (!locked) {
                    throw new CashRegisterError("Não é possível inserir movimentação, caixa não está aberto.");
                }

                if (data.type === "withdraw") {
                    const balance = await getCashBalance(locked, session);
                    if (toCents(data.value) > balance) {
                        throw new CashRegisterError(`Sangria maior que o saldo em dinheiro do caixa (${formatMoney(balance)})`);
                    }
                }

                const [saved] = await CashRegisterMovements.create([data], { session });
                return saved;
            });
            return ApiResponse.success(process).send(res);
        } catch (e) {
            next(e);
        }
    }

}

/** Saldo em dinheiro: abertura + recebimentos nas formas marcadas como dinheiro + suprimentos - sangrias */
async function getCashBalance(cash: { _id: any, openValue?: number | null }, session?: mongoose.ClientSession) {
    const payments = await PaymentController.getPayments({ cashRegisterId: cash._id }, session);
    const cashReceived = payments.filter((p) => p.isCash).reduce((sum, p) => sum + p.total, 0);
    const movements = await CashRegisterMovements.find({ cashRegisterId: cash._id }, null, { session });
    const supplies = movements.filter((m) => m.type === "supply").reduce((sum, m) => sum + m.value, 0);
    const withdraws = movements.filter((m) => m.type === "withdraw").reduce((sum, m) => sum + m.value, 0);
    return toCents((cash.openValue ?? 0) + cashReceived + supplies - withdraws);
}

/** Junta a cada valor informado o esperado: na forma em dinheiro, o saldo da gaveta; nas outras, os recebimentos. */
async function withExpected<T extends { methodId: string }>(cash: { _id: any, openValue?: number | null }, values: T[], session: mongoose.ClientSession) {
    const balance = await getCashBalance(cash, session);
    const payments = await PaymentController.getPayments({ cashRegisterId: cash._id }, session);
    const cashMethods = await PaymentMethods.find({ _id: { $in: values.map((v) => v.methodId) }, isCash: true }, "_id", { session });
    return values.map((value) => ({
        ...value,
        expected: cashMethods.some((m) => String(m._id) === value.methodId)
            ? balance
            : toCents(payments.find((p) => String(p._id) === value.methodId)?.total ?? 0),
    }));
}

async function findCashRegister(id: string) {
    const cash = await CashRegister.findById(id);

    if (!cash) {
        throw new NotFoundError("ID do caixa é inválido ou não foi localizado");
    }

    return cash;
}

async function getOpenCashRegister(created_by: string) {
    const cashRegisters = await CashRegister.findOne({
        created_by: new ObjectId(created_by),
        status: 'open'
    });
    return cashRegisters;
}

export {getOpenCashRegister, CashRegisterController};
