import { Category, ICategory } from "../models/Categories";
import { IProduct } from "../domain/types/IProduct";
import mongoose from "mongoose";
import ICategoryRepository from "../domain/interfaces/ICategoryRepository";
import { RegexBuilder } from "../utils/regexBuilder";
import { Products } from "../models/products/Products";
import BadRequestError from "../models/errors/BadRequest";
import NotFoundError from "../models/errors/NotFound";
import ICloudService from "../domain/interfaces/ICloudService";
import { delay, inject, injectable, registry } from "tsyringe";
import MenuItems from "../models/MenuItems";
import { AddOnes } from "../models/products/AddOnes";


var ObjectId = mongoose.Types.ObjectId;

const requiredAddOnes = (product: IProduct) => (product.addOnes ?? []).filter((e) => e.isRequired).map((e) => String(e._id));

@injectable()
@registry([
    {
        token: `ICategoryRepository`,
        useToken: delay(() => MongoCategoryRepository)
    }
])
export default class MongoCategoryRepository implements ICategoryRepository {

    constructor(@inject("ICloudService") private readonly cloudService: ICloudService) {}

    async getMenuItems(storeCode: string, categoryId?: string): Promise<ICategory[]> {
        const productQuery = { 'isActive': true } as any;
        if (categoryId) {
            productQuery['category'] = new ObjectId(categoryId)
        }
        const data = await MenuItems.aggregate<ICategory>([
            {
                $match: {
                    storeCode: new ObjectId(storeCode)
                }
            },
            {
                $lookup: {
                    from: "products",
                    localField: "_id",
                    foreignField: "category",
                    as: "products",
                    pipeline: [{ $match: productQuery }],
                },
            },
            {
                $project: {
                    // _id: 0,
                    storeCode: 0,
                    // "products.preparacao": 0,
                    "products.categoria": 0,
                    "products.storeCode": 0,
                    // "products.status": 0,
                    "products.dataInsercao": 0,
                    "products.categoryId": 0,
                    "products.category": 0,
                    "products.createDate": 0,
                    "products.isActive": 0,
                },
            },
            {
                $sort: {
                    ordenacao: 1,
                },
            },
        ]);
        const addOnePrices = await this.requiredAddOnePrices(storeCode, data);

        data.forEach((category) => {
            // A imagem da categoria vai só na categoria: em base64, repetida por produto, pesava a resposta
            category.products?.sort((a, b) => (a.produto ?? "").localeCompare(b.produto ?? "", "pt-BR", { numeric: true }));
            category.products?.forEach((products: any) => {
                const required = requiredAddOnes(products).map((id) => addOnePrices.get(id) ?? []);
                // Obrigatório com custo: o preço do produto sozinho não é o que a pessoa paga
                if (required.some((prices) => prices.some((price) => price > 0))) {
                    products.startingPrice = required.reduce((total, prices) => total + (prices.length ? Math.min(...prices) : 0), products.preco ?? 0);
                }
                products.category = {
                    nome: category.nome,
                    storeCode: category.storeCode,
                    ordenacao: category.ordenacao,
                    createDate: category.createDate,
                    _id: category._id,
                },
                // Sem capa marcada, vale a primeira imagem. Produto antigo pode não ter o campo
                products.thumbnail = (products.images?.find((e: any) => e.thumbnail) ?? products.images?.[0])?.link || ""
            })
        })

        return data;
    }

    /** Preços dos itens de cada complemento obrigatório do cardápio. */
    private async requiredAddOnePrices(storeCode: string, categories: ICategory[]): Promise<Map<string, number[]>> {
        const ids = [...new Set(categories.flatMap((category) => category.products ?? []).flatMap(requiredAddOnes))];
        if (!ids.length) return new Map();

        const addOnes = await AddOnes.find({ _id: { $in: ids }, storeCode: new ObjectId(storeCode) });
        return new Map(addOnes.map((addOne) => [String(addOne._id), (addOne.items ?? []).map((item) => item.price ?? 0)]));
    }

    updateOrdenation(storeCode: string, data: Array<{ id: string; ordenacao: number; }>): Promise<any> {
        
        return Promise.all(
            data.map((val) => Category.updateOne({
                storeCode: new ObjectId(storeCode),
                _id: val.id,
            }, {
                ordenacao: val.ordenacao
            }))
        );
    }

    async update(id: string, data: Partial<{ nome: string; image: string; }>): Promise<ICategory | null> {
        
        await this.getCategoryData(id);

        return Category.findByIdAndUpdate(id, data);
    }

    
    async deleteOne(id: string): Promise<ICategory | null> {
        
        await this.getCategoryData(id);

        await this.checkProducts(id);


        return Category.findOneAndDelete({
            _id: new ObjectId(id)
        })
    }
    add(category: ICategory): Promise<ICategory> {
        return new Category(category).save();
    }

    findOne(id: string): Promise<ICategory | null> {
        return Category.findById(id);
    }

    findAll(storeCode: string, id?: string, nome?: string): Promise<Array<ICategory>> {
        const query: Partial<{
            storeCode: any,
            _id: any,
            nome: any
        }> = {
            storeCode: new ObjectId(storeCode)
        }
        if (id) {
            query._id = new ObjectId(id)
        }
        if (nome) {
            query.nome = RegexBuilder.searchByName(nome)
        }
        return Category.find(query)
    }

    private async checkProducts(categoryId: string) {
        const products = await Products.find({
            category: new ObjectId(categoryId),
        })
        if (products.length) {
            throw new BadRequestError("Categoria não pode ser excluida se possuir produtos cadastrados")
        }
    }

    private async getCategoryData(id: string) {

        const category = await this.findOne(id);

        if (!category) {
            throw new NotFoundError("Categoria não localizada");
        }

        return category;
    }

}