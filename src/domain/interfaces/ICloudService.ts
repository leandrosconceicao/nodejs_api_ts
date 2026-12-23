import { IEstablishments } from "../../models/Establishments";
import { IOrder } from "../../models/Orders";
import { IDeliveryOrder } from "../types/IDeliveryOrder";
import { IPrinterSpool } from "../types/IPrinterSpool";
import { IPrinters } from "../types/IPrinters";

export interface INotification {
    token: string, 
    title?: string, 
    body?: string, 
    data?: {[key: string]: string}
}

export default interface ICloudService {
    
    uploadFile(data: {path?: string, data?: string}) : Promise<string>

    notifyUsers(token: string, title?: string, body?: string, data?: {
        [key: string]: string;
    }) : Promise<void>

    notifyMultipleUsers(messages: INotification[]) : Promise<void>

    pushSpoolData(order: IPrinterSpool) : Promise<IPrinterSpool>;

    removeSpoolData(storeCode: string, id: string) : Promise<void>;

    /** Tira a impressora dos itens da fila cujo tipo ela não imprime mais (removida: todos). */
    dropPrinterFromSpool(printer: IPrinters) : Promise<void>;

    findSpoolData(storeCode: string) : Promise<Array<IPrinterSpool>>;

    addPreparationOrder(order: IOrder) : Promise<void>;

    updateWithdrawOrder(order: IOrder) : Promise<void>;

    addWithdrawOrder(order: IOrder) : Promise<void>;

    removePreparationOrder(order: IOrder) : Promise<void>;

    checkPreparationOrders(companyId: string, days: number) : Promise<void>;
    deleteBucketFile(path: string) : Promise<void>;

    addDeliveryOrder(storeCode: string, order: IDeliveryOrder) : Promise<void>;

    setEstablishment(storeCode: string, data: Partial<IEstablishments>) : Promise<void>;

    establishmentEventNotify(storeCode: string, date: Date) : Promise<void>;
}