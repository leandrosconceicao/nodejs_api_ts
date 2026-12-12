import { NextFunction, Request, RequestHandler, Response } from "express";
import ForbiddenAcessError from "../domain/exceptions/ForbiddenAcessError";
import { isAdmin } from "../domain/policies/storePolicy";
import { Accounts } from "../models/Accounts";
import UnauthorizedError from "../models/errors/UnauthorizedError";
import { OrderStatus, OrderType } from "../models/Orders";
import { Users } from "../models/Users";
import { ownRecords, sameStore } from "./storeAccess";
import { customerContactValidation } from "../domain/types/IDeliveryOrder";

/**
 * Sem login, o cliente cria somente pedido de retirada, e o servidor define
 * os campos que são exclusivos da loja. Usar depois de optionalAuthenticate.
 */
export function restrictCustomerOrder(req: Request, _: Response, next: NextFunction) {
    if (req.autenticatedUser)
        return next();

    if (req.body?.orderType !== OrderType.withdraw)
        return next(new UnauthorizedError("Autenticação obrigatória para este tipo de pedido"));

    const { createdBy, accountId, updated_by, pedidosId, ...order } = req.body;

    const contact = customerContactValidation.safeParse(order.client ?? {});
    if (!contact.success)
        return next(contact.error);

    req.body = {
        ...order,
        client: { ...order.client, ...contact.data },
        discount: 0,
        status: OrderStatus.pending,
        products: Array.isArray(order.products)
            ? order.products.map((product: object) => ({ ...product, setupIsFinished: false }))
            : order.products,
    };

    next();
}

const whenAuthenticated = (handler: RequestHandler): RequestHandler =>
    (req, res, next) => req.autenticatedUser ? handler(req, res, next) : next();

/** O operador lança somente pedidos em conta; os demais tipos passam pelo caixa. */
function restrictOperatorOrder(req: Request, _: Response, next: NextFunction) {
    if (!isAdmin(req.autenticatedUser!) && req.body?.orderType !== OrderType.account)
        return next(new ForbiddenAcessError("Somente o administrador pode lançar este tipo de pedido"));

    next();
}

/** Para o pedido criado pela loja: tudo o que ele referencia precisa ser dela. */
export const storeOrderChecks = [
    restrictOperatorOrder,
    sameStore((req) => req.body?.storeCode),
    ownRecords(Users, (req) => req.body?.createdBy),
    ownRecords(Accounts, (req) => req.body?.accountId),
].map(whenAuthenticated);
