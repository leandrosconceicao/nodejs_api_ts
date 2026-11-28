import crypto from "crypto";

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
