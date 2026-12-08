import { NextFunction, Request, Response } from "express";
import { container } from "tsyringe";
import { z } from "zod";
import IUserRepository from "../domain/interfaces/IUserRepository";
import ForbiddenAcessError from "../domain/exceptions/ForbiddenAcessError";
import UnauthorizedError from "../models/errors/UnauthorizedError";
import { IUsers } from "../models/Users";
import { idValidation } from "../utils/defaultValidations";
import TokenGenerator from "../utils/tokenGenerator";

const claimsValidation = z.object({
    id: idValidation,
    tv: z.number().int(),
});

const invalidSession = () => new UnauthorizedError("Sessão inválida");

/** Valida o token e carrega o usuário atual do banco em req.autenticatedUser. */
export async function authenticate(req: Request, _: Response, next: NextFunction) {
    try {
        const claims = claimsValidation.safeParse(TokenGenerator.verify(req.headers.authorization ?? ""));

        if (!claims.success)
            throw invalidSession();

        const user = await container.resolve<IUserRepository>("IUserRepository").findForAuth(claims.data.id);

        if (!user || user.deleted || (user.tokenVersion ?? 0) !== claims.data.tv)
            throw invalidSession();

        if (!user.isActive)
            throw new ForbiddenAcessError("Usuário não está ativo");

        req.autenticatedUser = user;

        next();
    } catch (e) {
        next(e);
    }
}

/** Para rotas usadas também sem login: sem o cabeçalho, segue como cliente anônimo. */
export function optionalAuthenticate(req: Request, res: Response, next: NextFunction) {
    return req.headers.authorization ? authenticate(req, res, next) : next();
}

/** Exige um dos perfis informados. Usar sempre depois de authenticate. */
export const requireRole = (...roles: IUsers["group_user"][]) =>
    (req: Request, _: Response, next: NextFunction) => {
        const role = req.autenticatedUser?.group_user;
        next(role && roles.includes(role) ? undefined : new ForbiddenAcessError());
    };

/** Exige administrador apenas quando a requisição atende à condição. */
export const adminWhen = (applies: (req: Request) => boolean) => {
    const check = requireRole("1", "99");
    return (req: Request, res: Response, next: NextFunction) => applies(req) ? check(req, res, next) : next();
};

export const adminOnly = [authenticate, requireRole("1", "99")];

export const superUserOnly = [authenticate, requireRole("99")];
