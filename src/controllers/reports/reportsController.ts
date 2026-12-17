import mongoose from "mongoose";
import {z} from "zod";
import {IOrder, IOrderProduct, Orders, OrderType} from "../../models/Orders";
import { Products } from "../../models/products/Products";
import { PeriodQuery, DateQuery } from "../../utils/PeriodQuery";
import { Request, Response, NextFunction } from "express";
import ApiResponse from "../../models/base/ApiResponse";
import NotFoundError from "../../models/errors/NotFound";
import { idValidation } from "../../utils/defaultValidations";
import ReportHandler from "../../domain/handlers/reports/reportsHandler";
import { salesByProducts, salesBySellers } from "../../domain/handlers/reports/salesReports";
import { IProduct } from "../../domain/types/IProduct";

var ObjectId = mongoose.Types.ObjectId;

interface ReportQuery {
    storeCode: mongoose.Types.ObjectId,
    createdAt: DateQuery,
    createdBy?: mongoose.Types.ObjectId,
    orderType?: string,
    products?: any,
    status: any,
    updated_at?: any,
}

const storePeriodValidation = z.object({
    storeCode: idValidation,
    from: z.string().datetime({offset: true}),
    to: z.string().datetime({offset: true}),
    category: idValidation.optional(),
});

interface IPreparation {
    order?: string,
    products?: IOrderProduct[],
    discount?: number,
};

export default class ReportsController {

    static async salesByProducts(req: Request, res: Response, next: NextFunction) {
        try {
            const { storeCode, from, to, category } = storePeriodValidation.parse(req.query);
            ApiResponse.success(await salesByProducts(storeCode, new PeriodQuery(from, to).build(), category)).send(res);
        } catch (e) {
            next(e);
        }
    }

    static async salesBySellers(req: Request, res: Response, next: NextFunction) {
        try {
            const { storeCode, from, to } = storePeriodValidation.parse(req.query);
            ApiResponse.success(await salesBySellers(storeCode, new PeriodQuery(from, to).build())).send(res);
        } catch (e) {
            next(e);
        }
    }

    static async establishmentAnaltic(req: Request, res: Response, next: NextFunction) {
        try {
            const storeCode = idValidation.parse(req.params.id);
            const query = z.object({
                from: z.string().datetime({offset: true}),
                to: z.string().datetime({offset: true})
            })
            .transform((val) => {
                return new PeriodQuery(val.from, val.to).build();
            })
            .parse(req.query);

            const report = await new ReportHandler().getAnalyticData(storeCode, query)
            ApiResponse.success(report).send(res);
        } catch (e) {
            next(e);
        }
    }

    static async getPaymentsByCashregister(req: Request, res: Response, next: NextFunction) {
        try {
            const id = idValidation.parse(req.params.id);
            const data = await new ReportHandler().getCashRegister(new ObjectId(id));
            ApiResponse.success(data).send(res);
        } catch (e) {
            next(e);
        }
    }

    static async getPayments(req: Request, res: Response, next: NextFunction) {
        try {
            const query = z.object({
                storeCode: idValidation,
                from: z.string().datetime({offset: true}),
                to: z.string().datetime({offset: true})
            }).parse(req.query)
            
            const data = await new ReportHandler().getPaymentsByMethods(query)
            
            ApiResponse.success(data).send(res);
        } catch (e) {
            next(e);
        }
    }

    static async quantifySales(req: Request, res: Response, next: NextFunction) {
        try {
            const query: Partial<ReportQuery> = {
                status: {
                    $ne: "cancelled"
                }
            }
            z.object({
                storeCode: idValidation,
                from: z.string().datetime({offset: true}),
                to: z.string().datetime({offset: true}),
                type: z.nativeEnum(OrderType).optional(),
                saller: idValidation.optional(),
                product: idValidation.or(z.array(idValidation)).optional()
            })
            .transform((value) => {
                
                query.storeCode = new ObjectId(value.storeCode);

                query.createdAt = new PeriodQuery(value.from, value.to).build();

                if (value.type) {
                    query.orderType = value.type;
                }

                if (value.saller) {
                    query.createdBy = new ObjectId(value.saller)
                }

                if (value.product) {
                    const isList = typeof value.product === "object";
                    const prods = isList ? (value.product as Array<any>) : [value.product];
                    query.products = {
                        $elemMatch: {
                            productId: {
                                $in: prods.map((e) => new ObjectId(e as any))
                            }
                        }
                    }                    
                }
            })
            .parse(req.query);
            const consult = await Orders.find(query);
            if (!consult) {
                throw new NotFoundError("Busca não localizou dados");
            }
            return ApiResponse.success({
                totalValue: consult.reduce((a, b) => {
                    return a + (b.subTotal ?? 0.0)
                }, 0),
                orders: consult
            }).send(res);
        } catch (e) {
            next(e);
        }
    }

    static async quantifySalesByProduct(req: Request, res: Response, next: NextFunction) {
        try {
            const search: Partial<ReportQuery> = {};

            const query = z.object({
                storeCode: idValidation,
                from: z.string().datetime({offset: true}),
                to: z.string().datetime({offset: true}),
                saller: idValidation.optional(),
                type: z.nativeEnum(OrderType).optional(),
                product: idValidation.or(z.array(idValidation)).optional(),
                category: idValidation.optional(),
            })
            .transform((values) => {
                search.storeCode = new ObjectId(values.storeCode),

                search.createdAt = new PeriodQuery(values.from, values.to).build(),

                search.status = {
                    $ne: "cancelled"
                }

                if (values.saller) {
                    search.createdBy = new ObjectId(values.saller);
                }

                if (values.type) {
                    search.orderType = values.type;
                }

                return values;
            })
            .parse(req.query);

            const prods = await getProducts(query.category, query.product);

            const detailProducts : Array<Partial<{
                product: string,
                total: number,
                quantity: number
            }>> = [];

            for (let i = 0; i < prods.length; i++) {
                const prod = prods[i];
                const value: Partial<{
                    product: string,
                    total: number,
                    quantity: number
                }> = {}

                value.product = prod.produto;

                search.products = {
                    $elemMatch: {
                        productId: new ObjectId(prod._id)
                    }
                }

                const orders = await Orders.find(search);

                const data = prepareData(orders, [prod._id?.toString() ?? ""]);

                value.total = getTotal(data);

                value.quantity = getQuantity(data);

                detailProducts.push(value);
            }
            ApiResponse.success({
                totalSale: detailProducts.reduce((a, b) => a + (b.total ?? 0.0), 0.0),
                details: detailProducts
            }).send(res);

        } catch (e) {
            next(e);
        }
    }
}

async function getProducts(categoryId?: string | Array<string>, productId?: string | Array<string>) : Promise<Array<IProduct>> {
    if (categoryId) {
        let query;
        const isList = typeof categoryId === "object";
        if (isList) {
            query = {
                isActive: true,
                category: {
                    $in: categoryId.map((e) => new ObjectId(e))
                }
            }
        } else {
            query = {
                category: new ObjectId(categoryId),
                isActive: true
            }
        }
        return Products.find(query, {_id: 1, produto: 1});
    }
    return Products.find({_id: productId}, {_id: 1, produto: 1});
}

function prepareData(orders: Array<IOrder>, products: Array<string>) : Array<IPreparation> {
    
    const dt = orders.map((el) => {
        return <IPreparation>{
            order: el._id?.toString() ?? "",
            discount: el.discount,
            products: el.products.filter((prod: any) => products.includes(prod.productId.toString()))
        };
    })

    return dt;
}

function getTotal(data: Array<IPreparation>): number {
    return data.reduce((total, value) => {
        const sub = value.products?.reduce((a, b) => a + (b.subTotal ?? 0.0), 0.0) ?? 0.0;
        const tot = sub - (sub * (value.discount ?? 0.0))
        return total + tot;
    },  
      0
    );
  }

function getQuantity(data: IPreparation[]) : number {
    return data.reduce(
        (total, value) =>
          total +
          value.products?.reduce((tot: any, vl: any) => tot + vl.quantity, 0),
        0
      ) ?? 0.0;
}