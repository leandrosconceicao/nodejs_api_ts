import { NextFunction, Request, Response } from "express";
import ForbiddenAcessError from "../domain/exceptions/ForbiddenAcessError";
import { isSuperUser } from "../domain/policies/storePolicy";
import NotFoundError from "../models/errors/NotFound";

type Picker = (req: Request) => unknown;

interface CountableModel {
    countDocuments(filter: object): PromiseLike<number>;
}

const isEmpty = (value: unknown) => value === undefined || value === null || value === "";

const foreignStore = () => new ForbiddenAcessError("Não é permitido acessar dados de outro estabelecimento");

/**
 * Exige que o storeCode informado na requisição seja o do usuário.
 * Com `optional`, a ausência é aceita (o dado não é obrigatório na rota).
 * Usar sempre depois de authenticate.
 */
export const sameStore = (pick: Picker, { optional = false } = {}) =>
    (req: Request, _: Response, next: NextFunction) => {
        const user = req.autenticatedUser!;
        const storeCode = pick(req);

        if (isSuperUser(user) || (optional && isEmpty(storeCode)) || storeCode === String(user.storeCode))
            return next();

        next(foreignStore());
    };

/**
 * Exige que todos os registros referenciados (um ID ou uma lista) sejam da loja do usuário.
 * IDs ausentes são ignorados: a obrigatoriedade é validada pelo controller.
 */
export const ownRecords = (model: CountableModel, pick: Picker) =>
    async (req: Request, _: Response, next: NextFunction) => {
        try {
            const user = req.autenticatedUser!;

            if (isSuperUser(user))
                return next();

            const values = [pick(req)].flat().filter((value) => !isEmpty(value));

            // Recusa objetos, que poderiam ser interpretados como operadores na consulta
            if (values.some((value) => typeof value !== "string"))
                throw foreignStore();

            const ids = [...new Set(values)];

            if (ids.length && await model.countDocuments({ _id: { $in: ids }, storeCode: user.storeCode }) !== ids.length)
                throw new NotFoundError("Registro não localizado");

            next();
        } catch (e) {
            next(e);
        }
    };

/** Extrai um campo de cada item quando o corpo é uma lista. */
export const fromList = (list: unknown, field: string): unknown[] =>
    Array.isArray(list) ? list.map((item) => item?.[field]) : [];
