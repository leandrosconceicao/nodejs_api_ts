import mongoose, { ClientSession } from "mongoose";
import { Payments } from "../../../models/Payments";

/**
 * Registra o estorno dos pagamentos que atendem ao filtro e retorna quantos foram estornados.
 * O pagamento original é mantido e um lançamento com o valor negativo é criado.
 * Cada original é marcado de forma atômica, o que impede o estorno em duplicidade.
 */
export async function refundPayments(filter: object, userId: string, session: ClientSession): Promise<number> {
    let refunded = 0;

    for (;;) {
        // Retorna o documento anterior à marcação
        const original: any = await Payments.findOneAndUpdate(
            { ...filter, refunded: { $ne: true } },
            { refunded: true, userUpdated: userId },
            { session },
        ).lean();

        if (!original)
            return refunded;

        // O estorno tem identificador e data próprios; caixa, conta e pedido são os do original
        const { _id, createdAt, updatedAt, __v, ...copy } = original;

        await Payments.create([{ ...copy, total: -original.total, refunded: true, userUpdated: userId }], { session });

        refunded++;
    }
}

/** Executa em transação: ou tudo é gravado, ou nada. Exige replica set (padrão no Atlas). */
export const inTransaction = <T>(work: (session: ClientSession) => Promise<T>): Promise<T> =>
    mongoose.connection.transaction(work);
