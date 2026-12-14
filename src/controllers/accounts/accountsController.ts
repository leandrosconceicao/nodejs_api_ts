import {z} from "zod";
import { idValidation } from "../../utils/defaultValidations";
import ApiResponse from "../../models/base/ApiResponse";
import {AccountStatus, accountValidation, IAccount, IAccountSearch} from "../../models/Accounts";
import mongoose from "mongoose";
import { PeriodQuery } from "../../utils/PeriodQuery";
import { Request, Response, NextFunction } from "express";
import { clientsBasicInfoValidation } from "../../models/Clients";
import { autoInjectable, inject } from "tsyringe";
import IAccountRepository from "../../domain/interfaces/IAccountRepository";
import IOrderRepository from "../../domain/interfaces/IOrderRepository";
import { isAdmin } from "../../domain/policies/storePolicy";
import ForbiddenAcessError from "../../domain/exceptions/ForbiddenAcessError";
import BadRequestError from "../../models/errors/BadRequest";
var ObjectId = mongoose.Types.ObjectId;


@autoInjectable()
export default class AccountsController {

    constructor(
        @inject('IAccountRepository') private readonly accountRepository : IAccountRepository,
        @inject('IOrderRepository') private readonly orderRepository : IOrderRepository,
    ) {}

    findAll = async (req: Request, _: Response, next: NextFunction) => {
        try {
            const searchQuery = z.object({
                storeCode: idValidation,
                from: z.string().datetime({offset: true}),
                created_by: idValidation.optional(),
                to: z.string().datetime({offset: true}),
                createdAt: z.any().optional(),
                status: z.enum(['open', 'closed', 'checkSolicitation'])
                    .or(z.array(z.enum(['open', 'closed', 'checkSolicitation'])))
                    .optional(),
                deleted_id: z.null().optional(),
            })
            .transform((values) => {
                if (values.from && values.to) {
                    values.createdAt = new PeriodQuery(
                        values.from,
                        values.to
                    ).build();
                }

                return values as IAccountSearch;
            })
            .parse(req.query);

            delete searchQuery.from;
            delete searchQuery.to;

            req.result = this.accountRepository.findAll(searchQuery);
            next();
        } catch (e) {
            next(e);
        }

    }

    /**
     * Página da lista com o que falta pagar nas contas abertas (decisão de 12/12/2026: só nas abertas,
     * somado na consulta; guardar na conta arriscaria divergir do extrato).
     */
    withOpenTotals = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const accounts = (req.result as Array<{ toJSON: () => any }>).map((account) => account.toJSON());
            const open = accounts.filter((a) => a.status === AccountStatus.open).map((a) => String(a._id));
            const totals = open.length ? await this.accountRepository.totalsOf(open) : new Map();

            return ApiResponse.success(accounts.map((a) => ({ ...a, ...totals.get(String(a._id)) }))).send(res);
        } catch (e) {
            next(e);
        }
    }

    findOne = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);
            
            const account = await this.accountRepository.findOne(id);

            return ApiResponse.success(account).send(res);
        } catch (e) {
            next(e);
        }
    }

    addNew = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const newAccount = z.object({
                description: z.string().min(1),
                storeCode: idValidation,
                status: z.nativeEnum(AccountStatus).default(AccountStatus.open),
                created_by: idValidation.default(req.autenticatedUser?.id),
                client: clientsBasicInfoValidation.optional(),
            })
            .parse(req.body)

            const process = await this.accountRepository.addNew(newAccount as IAccount);

            return ApiResponse.success(process).send(res);

        } catch (e) {
            next(e);
        }
    }

    edit = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);
            const body = accountValidation.parse(req.body);

            if (body.status)
                await this.assertCanChangeStatus(req, id, body.status);

            const process = await this.accountRepository.update(id, body);
            return ApiResponse.success(process).send(res);
        } catch (e) {
            next(e);
        }
    }

    del = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);

            const deleted = await this.accountRepository.delete(id);
            
            return ApiResponse.success(deleted).send(res);
        } catch (e) {
            next(e);
        }
    }

    manageAccountTip = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const storeCode = idValidation.parse(req.params.storeCode);
            
            const accountId = idValidation.parse(req.params.accountId);

            const data = z.object({
                enabledTip: z.boolean()
            }).parse(req.body);

            await this.orderRepository.manageTipValue(storeCode, accountId, data.enabledTip)

            return ApiResponse.success(null, 204).send(res);
        } catch (e) {
            next(e);
        }
    }

    manageStatus = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = idValidation.parse(req.params.id);

            const data = z.object({
                status: z.enum(['open', 'closed', 'checkSolicitation'])
            }).parse(req.body);

            await this.assertCanChangeStatus(req, id, data.status);

            const updateProcess = await this.accountRepository.update(id, {
                status: data.status
            })

            return ApiResponse.success(updateProcess).send(res);
        } catch (e) {
            next(e);
        }
    }

    /** Fechar e reabrir são exclusivos do administrador. */
    private assertCanChangeStatus = async (req: Request, accountId: string, status: string) => {
        if (status === 'closed')
            return this.assertCanClose(req, accountId);

        if (!isAdmin(req.autenticatedUser!) && await this.accountRepository.isClosed(accountId))
            throw new ForbiddenAcessError("Somente o administrador pode reabrir a conta");
    }

    /** Somente o administrador fecha a conta, e apenas sem saldo em aberto. */
    private assertCanClose = async (req: Request, accountId: string) => {
        if (!isAdmin(req.autenticatedUser!))
            throw new ForbiddenAcessError("Somente o administrador pode fechar a conta");

        const account = await this.accountRepository.findOne(accountId);

        // Comparação em centavos, para não sofrer com a imprecisão decimal
        const balance = Math.round(((account.totalOrder ?? 0) - (account.totalPayment ?? 0)) * 100);

        if (balance > 0)
            throw new BadRequestError(`Conta não pode ser fechada, há saldo em aberto de R$ ${(balance / 100).toFixed(2).replace(".", ",")}`);
    }
}