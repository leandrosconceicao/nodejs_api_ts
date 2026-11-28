import Jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { IUsers } from '../models/Users';

const ALGORITHM = "HS256";
const ISSUER = "nodejs-api";
const AUDIENCE = "nodejs-api-clients";
const MIN_KEY_LENGTH = 32;

export default class TokenGenerator {
    /** Chamado na inicialização para que a API não suba sem uma chave adequada. */
    static assertKey(): string {
        const key = process.env.CHAVE_JWT ?? "";
        if (key.length < MIN_KEY_LENGTH)
            throw new Error(`CHAVE_JWT ausente ou com menos de ${MIN_KEY_LENGTH} caracteres`);
        return key;
    }

    static generate(user: IUsers) {
        return Jwt.sign({
            id: user.id,
            group_user: user.group_user,
            tv: user.tokenVersion ?? 0,
        }, TokenGenerator.assertKey(), {
            algorithm: ALGORITHM,
            expiresIn: '12h',
            issuer: ISSUER,
            audience: AUDIENCE,
        });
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
