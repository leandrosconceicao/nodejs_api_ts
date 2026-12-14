import { AccountTotals, IAccount, IAccountSearch, Receipt } from "../../models/Accounts";

export default interface IAccountRepository {

    findAll(query: IAccountSearch) : Promise<IAccount[]>;
    findOne(id: string) : Promise<Receipt>;
    delete(id: string) : Promise<IAccount>;
    update(id: string, data: object) : Promise<IAccount | null>;
    accountIsOpen(id: string) : Promise<boolean>;
    addNew(newAccount: Partial<IAccount>) : Promise<IAccount>;

    isClosed(id: string) : Promise<boolean>;

    /** Total dos pedidos (sem cancelados) e dos pagamentos de cada conta, pela mesma conta do extrato. */
    totalsOf(accountIds: string[]) : Promise<Map<string, AccountTotals>>;
}