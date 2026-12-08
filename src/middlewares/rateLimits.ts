import { Request } from "express";
import { ipKeyGenerator, Options, rateLimit } from "express-rate-limit";
import ApiResponse from "../models/base/ApiResponse";

// Contadores em memória: valem por instância e zeram a cada reinício.

const MINUTE = 60 * 1000;

/** No App Engine, o IP do cliente vem em um cabeçalho definido pela própria plataforma. */
const clientIp = (req: Request) =>
    ipKeyGenerator((process.env.GAE_ENV ? req.get("x-appengine-user-ip") : undefined) ?? req.ip ?? "");

const limiter = (options: Partial<Options>) => rateLimit({
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: clientIp,
    // Atrás do proxy do App Engine o IP vem de clientIp, não do X-Forwarded-For
    validate: { xForwardedForHeader: false },
    handler: (_, res) => new ApiResponse({
        statusProcess: false,
        message: "Muitas requisições. Aguarde alguns minutos e tente novamente.",
        status: 429,
    }).send(res),
    ...options,
});

/** Somente as tentativas que falham contam. Várias pessoas de uma loja podem usar o mesmo IP. */
export const loginLimits = [
    limiter({
        windowMs: 15 * MINUTE,
        limit: 10,
        skipSuccessfulRequests: true,
        keyGenerator: (req) => `${clientIp(req)}|${String(req.body?.email ?? "").toLowerCase()}`,
    }),
    limiter({ windowMs: 15 * MINUTE, limit: 50, skipSuccessfulRequests: true }),
];

/** Pedidos criados sem login. Usar depois de optionalAuthenticate, quando houver. */
export const anonymousOrderLimit = limiter({
    windowMs: 10 * MINUTE,
    limit: 20,
    skip: (req) => !!req.autenticatedUser,
});

export const publicReadLimit = limiter({ windowMs: MINUTE, limit: 300 });
