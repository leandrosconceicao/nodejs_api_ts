import express, { NextFunction, Request, Response } from "express";

const parseDefault = express.json({ limit: "1mb" });

/** Rotas que recebem imagem em base64. O corpo maior só é lido depois da autenticação. */
export const imageBody = express.json({ limit: "15mb" });

const IMAGE_ROUTES: Array<[method: string, path: RegExp]> = [
    ["POST", /^\/products\/?$/i],
    ["POST", /^\/categories\/?$/i],
    ["PUT", /^\/categories\/[^/]+\/?$/i],
];

/** Limite padrão para toda a API, deixando as rotas de imagem para imageBody. */
export function defaultBody(req: Request, res: Response, next: NextFunction) {
    if (IMAGE_ROUTES.some(([method, path]) => req.method === method && path.test(req.path)))
        return next();

    parseDefault(req, res, next);
}
