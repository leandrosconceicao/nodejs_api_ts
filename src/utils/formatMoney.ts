const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** Valor em reais como "R$ 1.234,50". */
export const formatMoney = (value: number): string => brl.format(value);

/** Arredonda para centavos: somas de decimais (0,7 + 0,1) não dão o valor exato. */
export const toCents = (value: number): number => Math.round(value * 100) / 100;
