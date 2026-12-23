import { delay, inject, injectable, registry } from "tsyringe";
import IEstablishmentRepository from "../domain/interfaces/IEstablishmentRepository";
import { Establishments, IEstablishments } from "../models/Establishments";
import NotFoundError from "../models/errors/NotFound";
import mongoose from "mongoose";
import ICloudService from "../domain/interfaces/ICloudService";
import { IClientOrders, OrderType } from "../models/Orders";
import BadRequestError from "../models/errors/BadRequest";
import { IDeliveryDistrict } from "../domain/types/IDeliveryDistrict";
import { DeliveryDistrict } from "../models/DeliveryDistricts";

var ObjectId = mongoose.Types.ObjectId;

@injectable()
@registry([
    {
        token: `IEstablishmentRepository`,
        useToken: delay(() => MongoEstablishmentRespository)
    }
])
export default class MongoEstablishmentRespository implements IEstablishmentRepository {

    constructor(
        @inject("ICloudService") private readonly service: ICloudService
    ) {}

    async addDeliveryDistrict(data: IDeliveryDistrict): Promise<IDeliveryDistrict> {
        const query = await DeliveryDistrict.findOne({
            description: data.description,
            storeCode: new ObjectId(data.storeCode)
        })

        if (query) {
            throw new BadRequestError(`Já existe um registro cadastrado com esse nome (${data.description}) para o seu estabelecimento`);
        }

        return DeliveryDistrict.create(data);
    }

    async getDeliveryDistrict(storeCode: string, cep?: string): Promise<IDeliveryDistrict[]> {
        const query : Partial<IDeliveryDistrict> = {
            storeCode: new ObjectId(storeCode),
            deleted: undefined,
        };

        if (cep) {
            query.cep = cep;
        }

        const data = await DeliveryDistrict.find(query);

        return data;
    }

    private findDeliveryDistrictById = async (storeCode: string, id: string) : Promise<IDeliveryDistrict> => {
        const data = await DeliveryDistrict.findOne({
            storeCode: new ObjectId(storeCode),
            _id: new ObjectId(id)
        });

        if (!data) 
            throw new NotFoundError("Registro não localizado");
        
        return data;
    }

    async deleteDeliveryDistrict(storeCode: string, id: string): Promise<IDeliveryDistrict | null> {
        
        const data = await this.findDeliveryDistrictById(storeCode, id);

        return DeliveryDistrict.findByIdAndUpdate(data._id, {
            deleted: true
        }, {
            new: true
        });
    }

    updateDeliveryDistrict = async (storeCode: string, id: string, data: Partial<IDeliveryDistrict>): Promise<IDeliveryDistrict | null> => {
        
        let deliveryDistrict = await this.findDeliveryDistrictById(storeCode, id);

        if (data.description) deliveryDistrict.description = data.description;

        if (data.value !== undefined) deliveryDistrict.value = data.value;

        if (data.cep) deliveryDistrict.cep = data.cep;

        return DeliveryDistrict.findOneAndUpdate({
            storeCode: new ObjectId(storeCode),
            _id: new ObjectId(id)
        }, {
            description: deliveryDistrict.description,
            value: deliveryDistrict.value,
            cep: deliveryDistrict.cep,
        }, {
            new: true
        });
    }

    async validateDiscount(id: string, discount?: number): Promise<void> {
        
        if (!discount) return;
        
        const store = await this.findOne(id);
        
        if (!store?.maxDiscountAllowed) return;

        // O desconto chega em percentual (5 = 5%) e o limite é gravado como fração (0.05)
        if (discount > store.maxDiscountAllowed * 100 + 1e-9)
            throw new BadRequestError(`Desconto solicitado é maior que o permitido.`)
    }

    async checkOpening(id: string, orderType: OrderType): Promise<void> {

        const establishment = await this.findOne(id);

        if (!establishment.services.customer_service) {
            throw new BadRequestError("Estabelecimento não está aberto no momento.");
        }
        if (orderType === "delivery") {
            if (!establishment.services.delivery) {
                throw new BadRequestError("Serviço de delivery não está disponível no momento.");
            }
        }
        if (orderType === "withdraw") {
            if (!establishment.services.withdraw) {
                throw new BadRequestError("Serviço de retira não está disponível no momento.");
            }
        }
    }

    async update(id: string, data: Partial<IEstablishments>): Promise<IEstablishments | null> {
        
        return Establishments.findByIdAndUpdate(id, data, {
            new: true
        });
    }

    async delete(id: string): Promise<IEstablishments | null> {
        const process = await Establishments.findOneAndUpdate({
            _id: new mongoose.Types.ObjectId(id)
        }, {
            $set: {
                deleted: true
            }
        });
        return process;
    }

    async add(newEstablishment: IEstablishments): Promise<IEstablishments> {
                
        return Establishments.create(newEstablishment,)
    }

    findAll(storeCode?: string): Promise<Array<IEstablishments>> {
        const filter = <{
            deleted: object,
            _id?: mongoose.Types.ObjectId
        }>{
            deleted: {
                $eq: null
            }
        };
        if (storeCode) {
            filter._id = new mongoose.Types.ObjectId(storeCode)
        }
        return Establishments.find(filter).select({ ownerId: 0 });
    }

    async findOne(id: string): Promise<IEstablishments> {

        let establishment;

        if (id.length === 6) {
            establishment = await Establishments.findOne({
                deleted: { $ne: true },
                $expr: { 
                    $regexMatch: { 
                        input: { 
                            $toString: '$_id' 
                        }, 
                        regex: `^${id}` 
                    } 
                }
            }).populate("deliveryDistricts").lean();
        } else {
            // Loja excluída não atende mais: pedidos, cardápio e parâmetros recebem 404
            establishment = await Establishments.findOne({ _id: id, deleted: { $ne: true } }).populate("deliveryDistricts").lean();
        }


        if (!establishment)
            throw new NotFoundError("Estabelecimento não localizado");

        return establishment;
    }
    
    getClientorders = async (storeCode: string, clientPhoneNumber: string): Promise<IClientOrders | undefined> => {
        const values = await Establishments.aggregate<IClientOrders>([
        {
            $match: {
                _id: new ObjectId(storeCode)
            }
        },
        {
            $lookup: {
            from: "orders",
            localField: "_id",
            foreignField: "storeCode",
            as: "orders",
            pipeline: [{
                    $match: {
                        "orderType": "withdraw",
                        status: {
                            $in: ["pending", "finished"]
                        },
                        "client.phoneNumber": clientPhoneNumber
                    }
                }]
            }
        },
        {
            $lookup: {
                from: "deliveryorders",
                localField: "_id",
                foreignField: "storeCode",
                as: "deliveryorders",
                pipeline: [{
                    $match: {
                        "client.phoneNumber": clientPhoneNumber
                    }
                }]
            }
        },
        {
            $project: {
                "_id": 0,
                "orders._id": 1,
                "orders.orderType": 1,
                "orders.accepted": 1,
                "orders.status": 1,
                "orders.observations": 1,
                "orders.storeCode": 1,
                "orders.payment": 1,
                "orders.pedidosId": 1,
                "orders.createdBy": 1,
                "orders.createdAt": 1,
                "orders.discount": 1,
                "deliveryorders._id": 1,
                "deliveryorders.storeCode": 1,
                "deliveryorders.deliveryTax": 1,
                "deliveryorders.status": 1,
                "deliveryorders.paymentMethod": 1,
                "deliveryorders.createdAt": 1,
                "deliveryorders.updatedAt": 1,
            }
        }
        ])

        if ((values?.length ?? 0) === 0) return undefined;

        return values[0];
    }
}