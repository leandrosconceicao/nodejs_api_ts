const DAY = 24 * 60 * 60 * 1000;

/** Chaves dos nós com `createdAt` mais antigo que [days] dias. Nó sem data válida nunca é considerado vencido. */
export function expiredKeys(nodes: Record<string, { createdAt?: string }> | null, days: number, now = new Date()): string[] {
    return Object.entries(nodes ?? {})
        .filter(([, node]) => Math.floor(Math.abs(now.getTime() - new Date(node?.createdAt ?? NaN).getTime()) / DAY) > days)
        .map(([key]) => key);
}
