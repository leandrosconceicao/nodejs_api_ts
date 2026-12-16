import { ClientSession } from "mongoose";
import { CashRegister } from "../../../models/CashRegister";
import ApiResponse from "../../../models/base/ApiResponse";
import { Payments } from "../../../models/Payments";

/**
 * Registra o estorno dos pagamentos que atendem ao filtro e retorna quantos foram estornados.
 * O pagamento original é mantido e um lançamento com o valor negativo é criado.
 * O valor sai do caixa aberto de quem estorna; sem caixa aberto, o estorno é recusado.
 * Cada original é marcado de forma atômica, o que impede o estorno em duplicidade.
 */
export async function refundPayments(filter: object, userId: string, session: ClientSession): Promise<number> {
    let refunded = 0;
    let cash: { _id: unknown } | null = null;

    for (;;) {
        // Retorna o documento anterior à marcação
        const original: any = await Payments.findOneAndUpdate(
            { ...filter, refunded: { $ne: true } },
            { refunded: true, userUpdated: userId },
            { session },
        ).lean();

        if (!original)
            return refunded;

        // Gravar no caixa impede que ele seja fechado durante o estorno
        cash ??= await CashRegister.findOneAndUpdate(
            { created_by: userId, status: "open" },
            { $inc: { movementSeq: 1 } },
            { session },
        );
        if (!cash)
            throw ApiResponse.badRequest("Abra o seu caixa para estornar: o valor sai do caixa de quem faz o estorno");

        // O estorno tem identificador, data e caixa próprios; conta e pedido são os do original
        const { _id, createdAt, updatedAt, __v, ...copy } = original;

        await Payments.create([{ ...copy, cashRegisterId: cash._id, total: -original.total, refunded: true, userUpdated: userId }], { session });

        refunded++;
    }
}
