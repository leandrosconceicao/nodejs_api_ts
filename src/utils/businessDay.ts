export const BUSINESS_TIME_ZONE = "America/Sao_Paulo";

/** O dia operacional vira às 4h, para não reiniciar a numeração no meio de um expediente noturno. */
export const BUSINESS_DAY_START_HOUR = 4;

/** Dia operacional (AAAA-MM-DD) a que o instante pertence. */
export const businessDay = (date = new Date()) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
        .format(new Date(date.getTime() - BUSINESS_DAY_START_HOUR * 60 * 60 * 1000));
