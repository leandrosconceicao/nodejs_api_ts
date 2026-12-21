import mongoose from 'mongoose';
import { idValidation } from '../utils/defaultValidations';
import { z } from 'zod';
var ObjectId = mongoose.Types.ObjectId;

const CASH_REGISTER_COMPARE_VALIDATION = z.object({
    cashId: idValidation,
    // O app que conta a gaveta envia true. Os anteriores mandavam só os recebimentos em dinheiro,
    // que não podem ser comparados com o saldo da gaveta
    cashCounted: z.boolean().optional(),
    valuesByMethod: z.array(z.object({
        methodId: idValidation,
        total: z.number()
    }))
});

interface ICashRegisterCompare {
    cashId: string,
    valuesByMethod: {
        methodId: string,
        methodData?: {
            description: string,
            isCash?: boolean
        },
        total: number,
        /** Valor esperado no fechamento; ausente nos caixas fechados por apps anteriores. */
        expected?: number
    }[]
}

const CASH_REGISTER_COMPARE_VALUES = new mongoose.Schema({
    methodId: {
        type: ObjectId,
        ref: 'paymentMethods'
    },
    total: Number,
    expected: { type: Number, default: undefined }
})

CASH_REGISTER_COMPARE_VALUES.virtual("methodData", {
    ref: "paymentMethods",
    localField: "methodId",
    foreignField: "_id",
    justOne: true
});

CASH_REGISTER_COMPARE_VALUES.set('toJSON', { virtuals: true });

const CASH_REGISTER_COMPARE_SCHEMA = new mongoose.Schema({
    cashId: {
        type: ObjectId,
        ref: 'cashRegister',
        unique: true,
        index: true
    },
    valuesByMethod: [CASH_REGISTER_COMPARE_VALUES]
}, { timestamps: true, });

const CashRegisterCompare = mongoose.model("cashRegisterCompare", CASH_REGISTER_COMPARE_SCHEMA);

export {CashRegisterCompare, CASH_REGISTER_COMPARE_VALIDATION, ICashRegisterCompare}