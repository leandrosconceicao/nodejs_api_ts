import { Request, Response, NextFunction } from "express";
import ApiResponse from "../../models/base/ApiResponse";
import { autoInjectable, inject } from "tsyringe";
import ICategoryRepository from "../../domain/interfaces/ICategoryRepository";
import { idValidation } from "../../utils/defaultValidations";
import IEstablishmentRepository from "../../domain/interfaces/IEstablishmentRepository";
import { IEstablishmentMenuItems } from "../../domain/interfaces/IEstablishmentMenuItems";
import { z } from "zod";
import { EstablishmentResponseDto } from "../../domain/dtos/establishment/establishment_dto";
@autoInjectable()
export default class MenuItemsController {

    constructor(
        @inject("ICategoryRepository") private readonly categoryRepository : ICategoryRepository,
        @inject("IEstablishmentRepository") private readonly establishmentRepository: IEstablishmentRepository
    ) {}

    get = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const storeCode = idValidation.parse(req.params.storeCode);

            await this.establishmentRepository.findOne(storeCode);

            const data = await this.categoryRepository.getMenuItems(storeCode);
            
            return ApiResponse.success(data).send(res);
        } catch (e) {
            next(e);
        }
    }
    
    getV2 = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.storeCode);

            const query = z.object({
                category: idValidation.optional()
            }).parse(req.query);

            const store = await this.establishmentRepository.findOne(id);
        
            const categories = await this.categoryRepository.getMenuItems(id, query.category);

            const data: IEstablishmentMenuItems = {
                company: new EstablishmentResponseDto(store),
                categories: categories
            };

            return ApiResponse.success(data).send(res);

        } catch (e) {
            next(e);
        }
    }
}