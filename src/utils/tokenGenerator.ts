import Jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { IUsers } from '../models/Users';

const ALGORITHM = "HS256";
const ISSUER = "nodejs-api";
const AUDIENCE = "nodejs-api-clients";
const MIN_KEY_LENGTH = 32;
const HOUR = 3600;
/** Validade de cada token. */
const TOKEN_TTL = 12 * HOUR;
/** Faltando menos que isto para vencer, a requisição recebe um token novo. */
const RENEW_WINDOW = 6 * HOUR;
/** Desde o login: depois disso não há renovação e é preciso entrar de novo. */
const MAX_SESSION = 72 * HOUR;

const nowInSeconds = () => Math.floor(Date.now() / 1000);

export type SessionClaims = { exp: number, iat: number, auth_time?: number };

export default class TokenGenerator {
    /** Chamado na inicialização para que a API não suba sem uma chave adequada. */
    static assertKey(): string {
        const key = process.env.CHAVE_JWT ?? "";
        if (key.length < MIN_KEY_LENGTH)
            throw new Error(`CHAVE_JWT ausente ou com menos de ${MIN_KEY_LENGTH} caracteres`);
        return key;
    }

    /** [authTime]: momento do login, mantido nas renovações; o token nunca passa do prazo máximo da sessão. */
    static generate(user: IUsers, authTime = nowInSeconds(), now = nowInSeconds()) {
        return Jwt.sign({
            id: user.id,
            group_user: user.group_user,
            tv: user.tokenVersion ?? 0,
            auth_time: authTime,
            iat: now,
            exp: Math.min(now + TOKEN_TTL, authTime + MAX_SESSION),
        }, TokenGenerator.assertKey(), {
            algorithm: ALGORITHM,
            issuer: ISSUER,
            audience: AUDIENCE,
        });
    }

    /** Token novo quando o atual está perto de vencer e a sessão ainda não chegou ao prazo máximo; senão null. */
    static renewed(user: IUsers, claims: SessionClaims, now = nowInSeconds()): string | null {
        // Tokens emitidos antes da renovação não têm auth_time: conta a partir da emissão
        const authTime = claims.auth_time ?? claims.iat;
        if (claims.exp - now > RENEW_WINDOW) return null;
        if (claims.exp >= authTime + MAX_SESSION) return null;
        return TokenGenerator.generate(user, authTime, now);
    }

    /** Aceita "Bearer <token>" e, durante a transição, o token sem prefixo. */
    static verify(authorization: string) {
        const token = authorization.replace(/^Bearer\s+/i, "");
        return Jwt.verify(token, TokenGenerator.assertKey(), {
            algorithms: [ALGORITHM],
            issuer: ISSUER,
            audience: AUDIENCE,
        });
    }

    static getToken() {
        return crypto.randomBytes(20).toString('hex');
    }

    static generateId() {
        return crypto.randomUUID();
    }


}
