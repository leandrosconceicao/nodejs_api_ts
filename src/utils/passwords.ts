import crypto from "crypto";
import { z } from "zod";

export const MIN_PASSWORD_LENGTH = 8;

/** Vale para senhas novas. As já cadastradas continuam aceitas no login. */
export const newPasswordValidation = z.string()
    .min(MIN_PASSWORD_LENGTH, { message: `A senha deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres` });

// Sem caracteres que se confundem ao ditar ou copiar (0/O, 1/l/I)
const TEMPORARY_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TEMPORARY_LENGTH = 10;

export const generateTemporaryPassword = () =>
    Array.from({ length: TEMPORARY_LENGTH }, () => TEMPORARY_ALPHABET[crypto.randomInt(TEMPORARY_ALPHABET.length)]).join("");

// Formato atual: s2$<salt>$<hash>. O anterior é só o hash, gerado com o salt fixo "salt".
const PREFIX = "s2$";
const KEY_LENGTH = 64;

const derive = (password: string, salt: string) =>
    new Promise<Buffer>((resolve, reject) =>
        crypto.scrypt(password, salt, KEY_LENGTH, (error, key) => error ? reject(error) : resolve(key)));

export const isLegacyHash = (stored: string) => !stored.startsWith(PREFIX);

export async function hashPassword(password: string): Promise<string> {
    const salt = crypto.randomBytes(16).toString("hex");
    return `${PREFIX}${salt}$${(await derive(password, salt)).toString("hex")}`;
}

export async function verifyPassword(password: string, stored?: string): Promise<boolean> {
    if (!stored) return false;

    const [salt, hash] = isLegacyHash(stored) ? ["salt", stored] : stored.slice(PREFIX.length).split("$");
    const expected = Buffer.from(hash ?? "", "hex");

    return expected.length === KEY_LENGTH && crypto.timingSafeEqual(await derive(password, salt), expected);
}
