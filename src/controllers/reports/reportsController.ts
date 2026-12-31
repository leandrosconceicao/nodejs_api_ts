import mongoose from "mongoose";
import {z} from "zod";
import {Orders, OrderType} from "../../models/Orders";
import { PeriodQuery, DateQuery } from "../../utils/PeriodQuery";
import { Request, Response, NextFunction } from "express";
import ApiResponse from "../../models/base/ApiResponse";
import NotFoundError from "../../models/errors/NotFound";
import { idValidation } from "../../utils/defaultValidations";
import ReportHandler from "../../domain/handlers/reports/reportsHandler";
import { salesByProducts, salesBySellers } from "../../domain/handlers/reports/salesReports";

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
}
