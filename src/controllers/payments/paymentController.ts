import mongoose from "mongoose";
import { Request, Response, NextFunction } from "express";
import ApiResponse from "../../models/base/ApiResponse";
import { IPaymentByMethod, PAYMENT_SEARCH_VALIDATION, Payments, paymentValidation } from "../../models/Payments";
import NotFoundError from "../../models/errors/NotFound";
import { getOpenCashRegister } from "./cashRegisterController";
import { idValidation } from "../../utils/defaultValidations";
import z from "zod";
import { Accounts } from "../../models/Accounts";
import { assertStorePaymentMethod } from "../../domain/handlers/orders/orderPricing";
import { refundPayments } from "../../domain/handlers/payments/refundPayments";
import { inTransaction } from "../../utils/transaction";
var ObjectId = mongoose.Types.ObjectId;

const populateUser = "userCreateDetail";
// Só o nome de quem lançou: a resposta não leva e-mail nem token de aviso
const userFields = "username";

export default class PaymentController {
    
    static async findAllByAccount(req: Request, res: Response, next: NextFunction) {
        try {
            const storeCode = idValidation.parse(req.params.storeCode);
            const accountId = idValidation.parse(req.params.accountId);
            const payments = await Payments.find({
                storeCode: storeCode,
                accountId: accountId
            })
            .populate("methodData");
            return ApiResponse.success(payments).send(res);
        } catch (e) {
            next(e);
        }
    }
    static async findAll(req: Request, res: Response, next: NextFunction) {
        try {
            const query = PAYMENT_SEARCH_VALIDATION.parse(req.query);
            req.result = Payments.find(query);
            next();
        } catch (e) {
            next(e);
        }
    }

    static async findOne(req: Request, res: Response, next: NextFunction) {
        try {
            const id = idValidation.parse(req.params.id);
            const payment = await Payments.findById(id)
                .populate(populateUser, userFields)
                .populate("methodData");
            if (!payment) {
                throw new NotFoundError("Pagamento não localizado");
            }
            return ApiResponse.success(payment).send(res);
        } catch (e) {
            next(e);
        }
    }

    static async add(req: Request, res: Response, next: NextFunction) {
        try {
            // Quem lança é o usuário autenticado, não o informado no corpo
            req.body.userCreate = req.autenticatedUser!.id;
            req.body.userUpdated = req.autenticatedUser!.id;
            const cashOpened = await getOpenCashRegister(req.body.userCreate);
            if (!cashOpened) {
                throw ApiResponse.badRequest("Usuário não possui caixa aberto para realizar lançamentos")
            }
            req.body.cashRegisterId = cashOpened._id.toString();
            const newPayment = await PaymentController.savePayment(req.body);
            const parsePayment = await newPayment.populate(populateUser, userFields);
            return ApiResponse.success(parsePayment).send(res);
        } catch (e) {
            next(e);
        }
    }

    static async rollBackPayments(req: Request, res: Response, next: NextFunction) {
        try {
            const validation = z.object({
                payments: z.array(idValidation).nonempty(),
            }).parse(req.body);

            // Quem estorna é o usuário autenticado
            const userId: string = req.autenticatedUser!.id;

            const refunded = await inTransaction((session) =>
                refundPayments({ _id: { $in: validation.payments } }, userId, session));

            if (!refunded) {
                return ApiResponse.badRequest("Pagamentos já foram estornados").send(res);
            }

            return ApiResponse.success().send(res);
        } catch (e) {
            next(e);
        }
    }

    // static async delete(req: Request, res: Response, next: NextFunction) {
    //     try {
    //         const {id} = req.body;
    //         const idVal = new Validators("id", id, "string").validate();
    //         if (!idVal.isValid) {
    //             throw new InvalidParameter(idVal);
    //         }
    //         const process = await Payments.findByIdAndDelete(id);
    //         if (!process.ok) {
    //             throw new NotFoundError("Pagamento não localizado");
    //         }
    //         return ApiResponse.success(process).send(res);
    //     } catch (e) {   
    //         next(e);
    //     }
    // }

    static async savePayment(value: any) {
        const data = paymentValidation.parse(value)
        if (data.accountId) {
            const account = await Accounts.findById(data.accountId);
            if (!account || account.deleted_id) {
                throw new NotFoundError("Conta não localizada");
            }
            if (account.status === "closed") {
                throw ApiResponse.badRequest("Conta fechada, impossível realizar lançamentos");
            }
        }
        // if (!data.value) {
        //     throw ApiResponse.invalidParameter("value");
        // }
        // if (data.value.txId) {
        //     const payment = await Payments.findOne({
        //         "value.txId": data.value.txId
        //     });
        //     return payment;
        // }
        await assertStorePaymentMethod(data.storeCode, data.method);
        const newPayment = new Payments(data);
        const process = await newPayment.save();
        return process;
    }

    static async getAccountPayments(accountId: string) {
        const data = await Payments.find({
            accountId: new ObjectId(accountId)
        })
        .populate(populateUser, userFields)
        .populate("value.methodData");
        return data;
    }

    static async getPayments(query: mongoose.FilterQuery<typeof Payments>, session?: mongoose.ClientSession) {
        return await Payments.aggregate<IPaymentByMethod>([
            {
              '$match': query
            }, {
              '$group': {
                '_id': '$method', 
                'total': {
                  '$sum': '$total'
                }
              }
            }, {
              '$lookup': {
                'from': 'paymentmethods', 
                'localField': '_id', 
                'foreignField': '_id', 
                'as': 'result'
              }
            }, {
              '$replaceRoot': {
                'newRoot': {
                  '$mergeObjects': [
                    {
                      '$arrayElemAt': [
                        '$result', 0
                      ]
                    }, '$$ROOT'
                  ]
                }
              }
            }, {
              '$project': {
                'total': 1, 
                'description': 1,
                'isCash': { '$eq': ['$isCash', true] }
              }
            }
          ], session ? { session } : undefined);
    }
}