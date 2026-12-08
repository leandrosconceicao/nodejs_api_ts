import { IUsers } from "../../models/Users";

/** O superusuário opera em todas as lojas; os demais, somente na própria. */
export const isSuperUser = (user: IUsers) => user.group_user === "99";

/** Administrador de loja ou superusuário. A loja do registro é conferida à parte. */
export const isAdmin = (user: IUsers) => user.group_user === "1" || isSuperUser(user);

/** Loja usada para filtrar listagens. Para o superusuário, a informada (ou todas). */
export const scopedStore = (user: IUsers, requested?: string) =>
    isSuperUser(user) ? requested : String(user.storeCode);
