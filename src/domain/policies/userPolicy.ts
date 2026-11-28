import { IUsers } from "../../models/Users";
import BadRequestError from "../../models/errors/BadRequest";
import ForbiddenAcessError from "../exceptions/ForbiddenAcessError";

type Group = IUsers["group_user"];

const RANK: Record<string, number> = { "2": 0, "1": 1, "99": 2 };

const sameStore = (a: unknown, b: unknown) => String(a) === String(b);

const isSuper = (user: IUsers) => user.group_user === "99";

const isStoreAdmin = (actor: IUsers, storeCode: unknown) =>
    actor.group_user === "1" && sameStore(actor.storeCode, storeCode);

/** Cada usuário edita a si mesmo; admin edita a própria loja; superusuário edita todos. */
export function assertCanAccessUser(actor: IUsers, target: IUsers) {
    if (String(actor.id) === String(target.id)) return;

    if (!isSuper(actor) && !isStoreAdmin(actor, target.storeCode))
        throw new ForbiddenAcessError();

    if (RANK[target.group_user] > RANK[actor.group_user])
        throw new ForbiddenAcessError();
}

export function assertCanPatchUser(actor: IUsers, target: IUsers, changes: {
    group_user?: Group,
    storeCode?: string,
    isActive?: boolean,
    changePassword?: boolean,
    pass?: string,
}) {
    assertCanAccessUser(actor, target);

    if (changes.group_user && RANK[changes.group_user] > RANK[actor.group_user])
        throw new ForbiddenAcessError("Não é permitido conceder um perfil superior ao seu");

    if (!isSuper(actor) && changes.storeCode && !sameStore(changes.storeCode, target.storeCode))
        throw new ForbiddenAcessError("Não é permitido transferir o usuário de estabelecimento");

    // Operadores podem reenviar os valores atuais, mas não alterá-los
    if (!isSuper(actor) && !isStoreAdmin(actor, target.storeCode)) {
        const changedGroup = changes.group_user !== undefined && changes.group_user !== target.group_user;
        const changedStatus = changes.isActive !== undefined && changes.isActive !== target.isActive;
        if (changedGroup || changedStatus || changes.changePassword)
            throw new ForbiddenAcessError();
    }

    if (changes.pass && String(actor.id) === String(target.id))
        throw new BadRequestError("Para alterar a própria senha, informe a senha atual (update_basic_info)");
}

export function assertCanCreateUser(actor: IUsers, data: { group_user?: Group, storeCode: unknown }) {
    if (!isSuper(actor) && !isStoreAdmin(actor, data.storeCode))
        throw new ForbiddenAcessError();

    if (RANK[data.group_user ?? "1"] > RANK[actor.group_user])
        throw new ForbiddenAcessError("Não é permitido conceder um perfil superior ao seu");
}
