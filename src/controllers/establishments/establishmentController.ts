import { Request, Response, NextFunction } from "express";
import { IEstablishments, establishmentAttributes, establishmentUpdateValidation } from "../../models/Establishments";
import { z } from "zod";
import ApiResponse from "../../models/base/ApiResponse";
import { idValidation } from "../../utils/defaultValidations";
import { autoInjectable, inject } from "tsyringe";
import IEstablishmentRepository from "../../domain/interfaces/IEstablishmentRepository";
import { cepValidation, deliveryDistrictValidation, IDeliveryDistrict } from "../../domain/types/IDeliveryDistrict";
import ICloudService from "../../domain/interfaces/ICloudService";
import { EstablishmentResponseDto } from "../../domain/dtos/establishment/establishment_dto";
import fireAndReport from "../../utils/fireAndReport";
import { scopedStore } from "../../domain/policies/storePolicy";

@autoInjectable()
export default class EstablishmentsController {

    constructor(
        @inject("IEstablishmentRepository") private readonly repository: IEstablishmentRepository,
        @inject("ICloudService") private readonly cloudService: ICloudService
    ) {

    }

    findAll = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const query = z.object({
                storeCode: idValidation.optional()
            }).parse(req.query);

            req.result = this.repository.findAll(scopedStore(req.autenticatedUser!, query.storeCode));
            next();
        } catch (e) {
            next(e);
        }
    }

    findOne = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = z.union([
                z.string().regex(/^[a-zA-Z0-9]{6}$/, {
                    message: "Id do estabelecimento é inválido"
                }),
                idValidation
            ]).parse(req.params.id);

            const establishment = await this.repository.findOne(id);

            return ApiResponse.success(new EstablishmentResponseDto(establishment)).send(res);
        } catch (e) {
            next(e);
        }
    }

    add = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const data = establishmentAttributes.parse(req.body);
            const newEst = await this.repository.add(data as IEstablishments)
            return ApiResponse.success(newEst).send(res);
        } catch (e) {
            next(e);
        }
    }

    delete = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);

            const process = await this.repository.delete(id);

            return ApiResponse.success(process).send(res);
        } catch (e) {
            next(e);
        }
    }

    put = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);

            const establishments = establishmentUpdateValidation.parse(req.body);

            const process = await this.repository.update(id, establishments as Partial<IEstablishments>)

            req.result = process;

            next();
        } catch (e) {
            next(e);
        }
    }

    getDeliveryDistricts = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const storeCode = idValidation.parse(req.params.storeCode);

            const query = z.object({
                cep: cepValidation.optional()
            }).parse(req.query);

            const data = await this.repository.getDeliveryDistrict(storeCode, query.cep);

            ApiResponse.success(data).send(res);

        } catch (e) {
            next(e);
        }
    }

    deleteDeliveryDistrict = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const storeCode = idValidation.parse(req.params.storeCode);

            const id = idValidation.parse(req.params.id);

            await this.repository.deleteDeliveryDistrict(storeCode, id);

            req.result = {
                storeCode,
                _id: id
            }

            next();

        } catch (e) {
            next(e);
        }
    }

    updateDeliveryDistrict = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const storeCode = idValidation.parse(req.params.storeCode);

            const id = idValidation.parse(req.params.id);

            const update = z.object({
                description: z.string().min(1).optional(),
                value: z.number().min(0).optional(), // zero é entrega grátis
                cep: cepValidation.optional(),
            }).parse(req.body);

            const updatedData = await this.repository.updateDeliveryDistrict(storeCode, id, update);

            req.result = updatedData;

            next();

        } catch (e) {
            next(e);
        }
    }

    addDeliveryDistrict = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const storeCode = idValidation.parse(req.params.storeCode);

            const data = deliveryDistrictValidation.parse(req.body);

            var deliveryData = data as any;

            deliveryData.storeCode = storeCode;

            const newData = await this.repository.addDeliveryDistrict(data as IDeliveryDistrict)

            req.result = newData;

            next();

        } catch (e) {
            next(e);
        }
    }

    sendToFirebase = async (req: Request, res: Response, next: NextFunction) => {
        try {
            fireAndReport(this.cloudService.setEstablishment(req.params.id.toString(), req.result));
        } catch (e) {
            next(e);
        } finally {
            return ApiResponse.success(req.result).send(res);
        }
    }

    sendDeliveryDistrictEvent = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const { storeCode } = req.result;

            fireAndReport(this.cloudService.establishmentEventNotify(storeCode.toString(), new Date()));
        } catch (e) {
            next(e);
        } finally {
            return ApiResponse.success(req.result).send(res);
        }
    }

    sendDeliveryDistrictDeleteEvent = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const { storeCode } = req.result;

            fireAndReport(this.cloudService.establishmentEventNotify(storeCode.toString(), new Date()));
        } catch (e) {
            next(e);
        } finally {
            res.sendStatus(204);
        }
    }



}