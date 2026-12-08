/**
 * Compara versões número por número ("2.10.0" é maior que "2.9.9" e menor que "3.0.0").
 * Partes ausentes valem zero e o sufixo de build ("+32") é ignorado.
 * Positivo se `a` for mais nova que `b`, negativo se for mais antiga, zero se forem iguais.
 */
export default function compareVersions(a: string, b: string): number {
    const parts = (version: string) => version.split("+")[0].split(".").map((part) => parseInt(part, 10) || 0);
    const [left, right] = [parts(a), parts(b)];

    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const difference = (left[i] ?? 0) - (right[i] ?? 0);
        if (difference)
            return difference;
    }
    return 0;
}
