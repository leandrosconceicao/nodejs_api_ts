const SENSITIVE_KEYS = /pass|senha|token|secret|authorization|pix|cgc|email|phone|address|ownerId|base64/i;

/** Serializa um valor mascarando credenciais e dados pessoais. */
export default function redact(value: unknown): string {
    return JSON.stringify(value, (key, content) => SENSITIVE_KEYS.test(key) ? "***" : content) ?? "";
}
