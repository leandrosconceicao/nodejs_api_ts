import { IUsers, IUserSearchQuery } from "../../models/Users";

export default interface IUserRepository {
    addUser(data: IUsers) : Promise<IUsers>;

    delete(id: string, updatedById: string) : Promise<IUsers | null>;

    findOne(id: string) : Promise<IUsers>;

    findForAuth(id: string) : Promise<IUsers | null>;

    findAll(query: IUserSearchQuery) : Promise<Array<IUsers>>;

    updateUserToken(id: string, token: string) : Promise<void>;

    updateUser(id: string, data: Partial<IUsers>) : Promise<IUsers | null>;

    autenticateUser(email: string, password: string) : Promise<IUsers>;

    updateUserPassword(userId: string, activePassword: string, newPassword: string) : Promise<void>;
}