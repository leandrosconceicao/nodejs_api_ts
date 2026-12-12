import BadRequestError from "../../../models/errors/BadRequest";
import { OrderStatus } from "../../../models/Orders";

/** Tempo máximo que um pedido de delivery espera pelo aceite da loja. */
export const DELIVERY_PENDING_EXPIRATION_MS = 30 * 60 * 1000;

/** Dois pedidos pendentes do mesmo telefone nesse intervalo são tratados como envio duplicado. */
export const DELIVERY_DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

/** Status em que o delivery não aceita mais alterações. */
export const TERMINAL_DELIVERY_STATUS = [OrderStatus.cancelled, OrderStatus.finished, OrderStatus.denied];

// Etapas do atendimento, sempre para a frente; pular etapas é permitido
const FLOW = [OrderStatus.accepted, OrderStatus.preparation, OrderStatus.onTheWay, OrderStatus.finished];

/** Valida a mudança de status do delivery. A finalização exige o pedido aceito (verificada pelo chamador). */
export function assertDeliveryTransition(from: OrderStatus, to: OrderStatus): void {
    if (from === OrderStatus.preparation && to === OrderStatus.preparation)
        throw new BadRequestError("Pedido já está em produção");

    if (from === OrderStatus.pending) {
        if (to === OrderStatus.preparation)
            throw new BadRequestError("Pedido pendente não pode iniciar preparação, realize o aceite do pedido primeiro.");

        if ([OrderStatus.accepted, OrderStatus.denied, OrderStatus.cancelled, OrderStatus.pending].includes(to))
            return;

        // Finalizar um pendente continua sendo recusado pela regra do pedido aceito
        if (to === OrderStatus.finished)
            return;

        throw new BadRequestError("Pedido pendente só pode ser aceito, recusado ou cancelado.");
    }

    if (to === OrderStatus.cancelled)
        return;

    // O aceite repetido segue até o controller, que responde "Pedido já aceito"
    if (from === OrderStatus.accepted && to === OrderStatus.accepted)
        return;

    const [current, next] = [FLOW.indexOf(from), FLOW.indexOf(to)];

    if (current < 0 || next <= current)
        throw new BadRequestError("Mudança de status não permitida para este pedido.");
}
