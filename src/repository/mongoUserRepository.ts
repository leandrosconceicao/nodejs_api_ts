import { injectable, registry, delay } from "tsyringe";
import IUserRepository from "../domain/interfaces/IUserRepository";
import { IUsers, IUserSearchQuery, Users } from "../models/Users";
import mongoose from "mongoose";
import NotFoundError from "../models/errors/NotFound";
import ForbiddenAcessError from "../domain/exceptions/ForbiddenAcessError";
import UnauthorizedError from "../models/errors/UnauthorizedError";
import ApiResponse from "../models/base/ApiResponse";
import { hashPassword, isLegacyHash, verifyPassword } from "../utils/passwords";
import ErrorAlerts from "../utils/errorAlerts";

var ObjectId = mongoose.Types.ObjectId;

@injectable()
@registry([
    {
        token: `IUserRepository`,
        useToken: delay(() => MongoUserRepository)
    }
])
export default class MongoUserRepository implements IUserRepository {

    async updateUserPassword(userId: string, activePassword: string, newPassword: string): Promise<void> {
        const user = await Users.findById(userId);

        if (!user || !await verifyPassword(activePassword, user.pass))
            throw ApiResponse.unauthorized("Usuário inválido ou credenciais inválidas");

        await Users.updateOne({
            _id: userId
        }, {
            pass: await hashPassword(newPassword),
            $inc: { tokenVersion: 1 }
        });
    }

    async autenticateUser(email: string, password: string): Promise<IUsers> {
        // O mesmo e-mail pode existir em mais de um estabelecimento
        const candidates = await Users.find({
            email,
            deleted: { $ne: true }
        })
            .populate("establishmentDetail");

        const matches = [];

        for (const candidate of candidates) {
            if (await verifyPassword(password, candidate.pass))
                matches.push(candidate);
        }

        if (!matches.length)
            throw new UnauthorizedError("Dados incorretos ou inválidos.")

        const user = matches.find((match) => match.isActive);

        if (!user)
            throw new ForbiddenAcessError("Usuário não está ativo")

        if (isLegacyHash(user.pass))
            await this.upgradePasswordHash(user, password);

        return user;
    }

    /** Converte o hash antigo no login. Não revoga tokens e não impede o acesso se falhar. */
    private async upgradePasswordHash(user: IUsers, password: string): Promise<void> {
        try {
            await Users.updateOne({ _id: user._id, pass: user.pass }, { pass: await hashPassword(password) });
        } catch (e) {
            await ErrorAlerts.sendDefaultAlert(e);
        }
    }

    updateUser(id: string, data: Partial<IUsers>): Promise<IUsers | null> {
        // Trocar a senha encerra as sessões abertas
        const update = data.pass ? { ...data, $inc: { tokenVersion: 1 } } : data;
        return Users.findByIdAndUpdate(id, update, { new: true });
    }

    async updateUserToken(id: string, token: string): Promise<void> {
        await Users.findByIdAndUpdate(id, {
            "token": token
        });
    }

    findAll(query: IUserSearchQuery): Promise<Array<IUsers>> {
        return Users.find(query).select({
            pass: 0
        })
    }

    findForAuth(id: string): Promise<IUsers | null> {
        return Users.findById(id).select({ pass: 0 });
    }

    async findOne(id: string): Promise<IUsers> {
        const user = await Users.findById(id)
            .populate("establishmentDetail");

        if (!user)
            throw new NotFoundError("Usuário não localizado");

        return user;
    }

    addUser(data: IUsers): Promise<IUsers> {
        return Users.create(data);
    }

    delete(id: string, updatedById: string): Promise<IUsers | null> {
        return Users.findOneAndUpdate({
            _id: new ObjectId(id)
        }, {
            $set: {
                deleted: true,
                updatedBy: updatedById,
            },
            $inc: { tokenVersion: 1 }
        }, {
            new: true
        });
    }
}