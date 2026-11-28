import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import ApiResponse from "../models/base/ApiResponse";

/** Protege rotas chamadas por agendadores. Sem CRON_SECRET configurado, recusa tudo. */
export default function cronSecretValidation(req: Request, _: Response, next: NextFunction) {
    const expected = Buffer.from(process.env.CRON_SECRET ?? "");
    const received = Buffer.from(req.get("x-cron-secret") ?? "");

    if (!expected.length || expected.length !== received.length || !crypto.timingSafeEqual(expected, received))
        return next(ApiResponse.unauthorized("Acesso não autorizado"));

    next();
}
