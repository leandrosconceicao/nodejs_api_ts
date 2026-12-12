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
    exp: z.number(),
    iat: z.number(),
    auth_time: z.number().optional(),
});

const invalidSession = () => new UnauthorizedError("Sessão inválida");

const validateSession = async (req: Request, res: Response, next: NextFunction, allows: (user: IUsers) => boolean) => {
    try {
        const claims = claimsValidation.safeParse(TokenGenerator.verify(req.headers.authorization ?? ""));

        if (!claims.success)
            throw invalidSession();

        const user = await container.resolve<IUserRepository>("IUserRepository").findForAuth(claims.data.id);

        if (!user || user.deleted || (user.tokenVersion ?? 0) !== claims.data.tv)
            throw invalidSession();

        if (!user.isActive)
            throw new ForbiddenAcessError("Usuário não está ativo");

        if (!allows(user))
            throw new ForbiddenAcessError("Troque a senha temporária para continuar");

        req.autenticatedUser = user;

        // Renovação deslizante: o app guarda o token que vier neste cabeçalho
        const renewed = TokenGenerator.renewed(user, claims.data);
        if (renewed) {
            res.set("Authorization", renewed);
            res.set("Access-Control-Expose-Headers", "Authorization");
        }

        next();
    } catch (e) {
        next(e);
    }
};

/**
 * Valida o token e carrega o usuário atual do banco em req.autenticatedUser.
 * Quem está com senha temporária é recusado até trocá-la.
 */
export function authenticate(req: Request, res: Response, next: NextFunction) {
    return validateSession(req, res, next, (user) => !user.changePassword);
}

/** Como authenticate, mas libera a pessoa com senha temporária no próprio cadastro (`:id`), para a troca. */
export function authenticateOwnPasswordChange(req: Request, res: Response, next: NextFunction) {
    return validateSession(req, res, next, (user) => !user.changePassword || req.params.id === String(user.id));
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
