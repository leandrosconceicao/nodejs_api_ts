import mongoose, { ClientSession } from "mongoose";

/** Executa em transação: ou tudo é gravado, ou nada. Exige replica set (padrão no Atlas). */
export const inTransaction = <T>(work: (session: ClientSession) => Promise<T>): Promise<T> =>
    mongoose.connection.transaction(work);
