import { injectable, registry, delay } from "tsyringe";
import IAppRepository from "../domain/interfaces/IAppRepository";
import { IApp, QuerySearch } from "../domain/types/IApp";
import Apps from "../models/Apps";
import compareVersions from "../utils/compareVersions";
import BadRequestError from "../models/errors/BadRequest";
import NotFoundError from "../models/errors/NotFound";

const THIS_APP = "gestor";

@injectable()
@registry([
    {
        token: `IAppRepository`,
        useToken: delay(() => MongoAppRepository)
    }
])
export class MongoAppRepository implements IAppRepository {

    findAll(query: QuerySearch): Promise<IApp[]> {
        return Apps.find(query);
    }

    async update(id: string, newData: Partial<IApp>): Promise<IApp> {
        
        const current = await this.findOne(id);

        // A abertura do app procura por este nome: renomeado, ninguém passa dela
        if (current.appsName === THIS_APP && newData.appsName !== undefined && newData.appsName.trim().toLowerCase() !== THIS_APP)
            throw new BadRequestError("O aplicativo gestor não pode ser renomeado");

        const app = await Apps.findByIdAndUpdate(id, newData, {new: true});

        return app!;

    }

    async validateVersion(appName: string, version: string): Promise<IApp> {
        const app = await Apps.findOne({
            appsName: appName
        })

        if (!app)
            throw new NotFoundError("App não localizado")

        if (compareVersions(app.version, version) > 0)
            throw new BadRequestError("Há uma nova versão do aplicativo disponível para atualização");

        return app;        
    }

    async delete(id: string) : Promise<IApp> {
        const app = await this.findOne(id);

        if (app.appsName === THIS_APP)
            throw new BadRequestError("O aplicativo gestor não pode ser excluído");

        const deletedApp = await Apps.findOneAndDelete({
            _id: app.id
        }, {
            new: true
        });

        return deletedApp!;
    }


    add(newApp: IApp): Promise<IApp> {
        return Apps.create(newApp);
    }

    findOne = async (id: string): Promise<IApp> => {
        const app = await Apps.findById(id);

        if (!app)
            throw new NotFoundError("App não localizado");

        return app;
    }

}