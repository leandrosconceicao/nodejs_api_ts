import { delay, injectable, registry } from "tsyringe";
import { IProductRepository } from "../domain/interfaces/IProductRepository";
import { ProductFilters, IProduct, IProductAddOne, IProductImages, ProductBatchUpdate } from "../domain/types/IProduct";
import NotFoundError from "../models/errors/NotFound";
import { AddOnes } from "../models/products/AddOnes";
import { Products } from "../models/products/Products";
import BadRequestError from "../models/errors/BadRequest";
import { IOrderProduct } from "../models/Orders";
import mongoose from "mongoose";
import { Category } from "../models/Categories";

var ObjectId = mongoose.Types.ObjectId;

@injectable()
@registry([
    {
        token: `IProductRepository`,
        useToken: delay(() => MongoProductRepository)
    }
])
export class MongoProductRepository implements IProductRepository {    

    removeImage = async (storeCode: string, productId: string, file: { filename: string; link: string; }): Promise<IProduct | null> => {
        await this.findByCompanyFilter(storeCode, productId);

        const update = await Products.findByIdAndUpdate(new ObjectId(productId), {
            $pull: {
                images: file
            }
        }, {
            new: true
        })
        
        return update;
    }

    async addImage(storeCode: string, productId: string, file: IProductImages): Promise<IProduct | null> {
        
        const company = await this.findByCompanyFilter(storeCode, productId);

        if (!(company.images?.some((e) => e.thumbnail) ?? false)) {
            file.thumbnail = true;
        }

        const update = await Products.findByIdAndUpdate(new ObjectId(productId), {
            $push: {
                images: file
            }
        }, {
            new: true
        })

        return update;
    }    

    findByCompanyFilter = async (storeCode: string, id: string): Promise<IProduct> => {
        const product = await Products.findOne({
            _id: new ObjectId(id),
            storeCode: new ObjectId(storeCode)
        })

        if (!product) {
            throw new NotFoundError("Produto não localizado")
        }

        return product;
    }

    update = async (id: string, data: Partial<IProduct>): Promise<IProduct | null> => {

        const product = await this.findOne(id);

        if (data.category) {
            const category = await Category.findById(data.category);

            if (!category) {
                throw new BadRequestError("Categoria não localizada");
            }
        }

        return Products.findByIdAndUpdate(id, data, {new: true});
    }

    async delete(id: string): Promise<void> {

        const data = await this.findOne(id);

        await Products.deleteOne(data._id);
    }

    add = async (data: IProduct): Promise<IProduct> => {
        const category = await Category.findById(`${data.category}`);
        
        if (!category)
            throw new NotFoundError("Categoria informada não foi localizada");

        const product = await Products.create(data);

        product.images = data.images;

        return product;
    }   

    findAll(query: ProductFilters): Promise<IProduct[]> {
        return Products.find(query).populate('category')
    }

    async findOne(id: string): Promise<IProduct> {
        const product = await this.getById(id);

        if (!product)
            throw new NotFoundError('Produto não localizado');

        if (product.addOnes?.length) {
            // Uma consulta para todos os adicionais, na ordem do produto
            const found = await AddOnes.find<IProductAddOne>({ _id: { $in: product.addOnes.map((e) => e._id) } });
            const byId = new Map(found.map((e) => [String(e._id), e]));
            for (const item of product.addOnes) {
                const addOne = byId.get(String(item._id));
                if (addOne) {
                    item.name = addOne.name;
                    item.type = addOne.type;
                    item.maxQtdAllowed = addOne.maxQtdAllowed;
                    item.items = addOne.items;
                }
            }
        }
        return product;
    }

    getById(id: string) : Promise<IProduct | null> {
        return Products.findById(id).populate('category');
    }
    
    async validateProducts(storeCode: string, products: IOrderProduct[]): Promise<void> {
        const found = await Products.find({
            storeCode: new ObjectId(storeCode),
            _id: { $in: products.map((e) => new ObjectId(e.productId.toString())) }
        });
        const byId = new Map(found.map((e) => [String(e._id), e]));

        // Na ordem do pedido: o erro cita o primeiro indisponível
        for (const prod of products) {
            if (!byId.get(prod.productId.toString())?.isActive)
                throw new BadRequestError(`Produto (${prod.productName}) não está disponível`)
        }
    }

    async batchUpdate(updates: ProductBatchUpdate[]): Promise<void> {
        const ids = updates.map((e) => e.id);
        const categories = updates.flatMap((e) => e.category ? [e.category] : []);
        const [products, knownCategories] = await Promise.all([
            Products.find({ _id: { $in: ids } }, { _id: 1 }),
            Category.find({ _id: { $in: categories } }, { _id: 1 }),
        ]);
        const known = new Set([...products, ...knownCategories].map((e) => String(e._id)));

        // Confere tudo antes de gravar: um item inválido não deixa o lote pela metade
        if (ids.some((id) => !known.has(id)))
            throw new NotFoundError("Produto não localizado");
        if (categories.some((id) => !known.has(id)))
            throw new NotFoundError("Categoria não localizada");

        await Products.bulkWrite(updates.map(({ id, ...data }) => ({
            updateOne: {
                filter: { _id: new ObjectId(id) },
                // Campo não enviado fica como está, em vez de virar nulo
                update: { $set: Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) }
            }
        })) as any);
    }

    setProductThumbnail = async (storeCode: string, productId: string, file: IProductImages): Promise<IProduct | null> => {
        
        const product = await this.findByCompanyFilter(storeCode, productId);

        const imageIndex = product.images?.findIndex(img => img.filename === file.filename && img.link === file.link);

        if (imageIndex === -1) {
            throw new NotFoundError('Image not found');
        }

        await Products.findByIdAndUpdate(new ObjectId(productId), {
            $set: {
                "images.$[].thumbnail": false
            }
        })

        const update = await Products.findByIdAndUpdate(
            new ObjectId(productId),
            {
                $set: {
                    [`images.${imageIndex}.thumbnail`]: file.thumbnail
                }
            },
            {
                new: true
            }
        );

        return update;
        
    }

    getProductImages = async (productIds: string[]): Promise<Map<string, string>> => {
        const products = await Products.find({ _id: { $in: productIds } }, { images: 1 });

        return new Map(products.map((e) => [String(e._id), e.thumbnail ?? ""]));
    }
}