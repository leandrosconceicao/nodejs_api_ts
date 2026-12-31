/** Formatos que o app exibe, reconhecidos pelos primeiros bytes; nome e extensão do arquivo não contam. */
export function imageType(data: Buffer): string | undefined {
    const starts = (hex: string, at = 0) => data.subarray(at, at + hex.length / 2).toString("hex") === hex;

    if (starts("ffd8ff")) return "image/jpeg";
    if (starts("89504e470d0a1a0a")) return "image/png";
    if (starts("474946383761") || starts("474946383961")) return "image/gif";
    if (starts("52494646") && starts("57454250", 8)) return "image/webp";
    if (starts("424d")) return "image/bmp";
}
