import { delay, inject, injectable, registry } from "tsyringe";
import ICloudService, { INotification } from "../../domain/interfaces/ICloudService";
import {getStorage, getDownloadURL} from "firebase-admin/storage";
import { getDatabase, Reference } from "firebase-admin/database";
import {getMessaging} from "firebase-admin/messaging";
import ErrorAlerts from "../errorAlerts";
import fireAndReport from "../fireAndReport";
import ISpoolHandler from "../../domain/interfaces/ISpoolHandler";
import { IPrinterSpool } from "../../domain/types/IPrinterSpool";
import { Message } from "firebase-admin/messaging";
import { IFirebaseOrder, IOrder, IOrderProduct, OrderType } from "../../models/Orders";
import IPrinterRepository from "../../domain/interfaces/IPrinterRepository";
import { IPrinters } from "../../domain/types/IPrinters";
import NotFoundError from "../../models/errors/NotFound";
import BadRequestError from "../../models/errors/BadRequest";
import { imageType } from "../imageType";
import { ISender } from "../../domain/interfaces/ISender";
import { IDeliveryOrder } from "../../domain/types/IDeliveryOrder";
import { Users } from "../../models/Users";
import { IEstablishments } from "../../models/Establishments";

import { expiredKeys } from "./expiredKeys";

const PREPARATION_PATH = "preparation";
const WITHDRAW_PATH = "withdraw";
const DELIVERY_PATH = "delivery";
const ESTABLISHMENT_PARAMETERS_PATH = "parameters";
const SPOOL_PATH = "spool";
const enviroment = process.env.ENVIROMENT;
const isDevelopment = enviroment === "development";

@injectable()
@registry([
    {
        token: "ICloudService",
        useToken: delay(() => CloudService)
    }
])
export default class CloudService implements ICloudService {

    constructor(
        @inject('ISpoolHandler') private readonly spoolHandler: ISpoolHandler,
        @inject("IPrinterRepository") private readonly printerRepository: IPrinterRepository,
        @inject("ISender") private readonly sender: ISender
    ) {}
    async removePreparationOrder(order: IOrder): Promise<void> {
        const db = getDatabase();
        await (isDevelopment ? db.ref(enviroment).child(`${order.storeCode}`) : db.ref(`${order.storeCode}`)).child(PREPARATION_PATH).child(`${order._id}`).remove()
    }

    /** Nó da loja no Realtime Database (em desenvolvimento, dentro do nó do ambiente). */
    protected storeRef(storeCode: string): Reference {
        const db = getDatabase();
        return isDevelopment ? db.ref(enviroment).child(storeCode) : db.ref(storeCode);
    }

    /**
     * O nó `withdraw/{pedido}` é legível por quem souber o ID do pedido (o app público o usa só
     * como gatilho de atualização). Por isso leva apenas o que identifica o pedido e seu andamento;
     * os dados do cliente ficam em `preparation`, restrito à loja.
     */
    static withdrawNode(order: IOrder) {
        return {
            _id: `${order._id}`,
            pedidosId: order.pedidosId,
            storeCode: `${order.storeCode}`,
            orderType: order.orderType,
            status: order.status,
            createdAt: order.createdAt?.toISOString() ?? new Date().toISOString(),
        };
    }

    async updateWithdrawOrder(order: IOrder): Promise<void> {
        await this.writeWithdrawOrder(order);
    }

    async addWithdrawOrder(order: IOrder): Promise<void> {
        await this.writeWithdrawOrder(order);
    }

    // set (e não update): troca o nó inteiro e apaga os dados do cliente que pedidos antigos ainda tenham
    private async writeWithdrawOrder(order: IOrder): Promise<void> {
        if (order.orderType !== OrderType.withdraw) return;
        await this.storeRef(`${order.storeCode}`).child(WITHDRAW_PATH).child(`${order._id}`).set(CloudService.withdrawNode(order));
    }

    async addPreparationOrder(order: IOrder): Promise<void> {
        const parsedOrder = this.handlerOrder(order);
        const db = getDatabase();
        await (isDevelopment ? db.ref(enviroment).child(`${order.storeCode}`) : db.ref(`${order.storeCode}`)).child(PREPARATION_PATH).child(`${order._id}`).set(parsedOrder)
    }

    async notifyMultipleUsers(messages: INotification[]): Promise<void> {
        try {
            const instance = getMessaging();
            await instance.sendEach(
                messages.map((e) => this.setNotification(e.token, e.title, e.body, e.data))
            )
        } catch (e) {
            ErrorAlerts.sendDefaultAlert(e)
        }
    }

    async findSpoolData(storeCode: string): Promise<Array<IPrinterSpool>> {
        const db = getDatabase();
        const ref = (isDevelopment ? db.ref(enviroment).child(storeCode) : db.ref(storeCode)).child(SPOOL_PATH);
    
        const snap = await ref.get();
        const values = snap.val();
        return values;
    }

    async removeSpoolData(storeCode: string, id: string): Promise<void> {
        const db = getDatabase();
        const ref = (isDevelopment ? db.ref(enviroment).child(storeCode) : db.ref(storeCode)).child(SPOOL_PATH);
        const snap = await ref.get();
        const values = snap.val();
        if (values) {
            const value = Object.entries(values).find((data) => (data[1] as IPrinterSpool).orderId === id)
            if (value?.length) {
                await ref.child(value[0]).remove();
            }
        }
    }

    async dropPrinterFromSpool(printer: IPrinters): Promise<void> {
        const keep = printer.deleted ? [] : printer.spools.filter((e) => e.enabled).map((e) => e.type);
        await this.storeRef(printer.storeCode.toString()).child(SPOOL_PATH)
            .transaction((items) => CloudService.withoutPrinter(items, printer.address, keep));
    }

    /**
     * Fila sem a impressora nos itens de tipo fora de `keep`; o item sem impressoras sai da fila.
     * Sem isso o item fica no Firebase e sai se a impressora voltar a ser usada.
     */
    static withoutPrinter(items: Record<string, any> | null, address: string, keep: string[]) {
        if (!items) return items;
        const result: Record<string, any> = {};
        for (const [key, item] of Object.entries(items)) {
            // O Firebase devolve como mapa as listas com índices faltando
            const printers: any[] = Object.values(item?.printers ?? {}).filter(Boolean);
            const remaining = keep.includes(item?.type) ? printers : printers.filter((e) => e.address !== address);
            if (remaining.length) result[key] = remaining.length === printers.length ? item : { ...item, printers: remaining };
        }
        return result;
    }

    async pushSpoolData(spool: IPrinterSpool): Promise<IPrinterSpool> {
        
        const printers = await this.printerRepository.findAll(spool.storeCode?.toString() ?? "", spool.type);

        if (!printers?.length) {
            throw new NotFoundError("Fila de impressão não está habilitada");
        }

        spool.printers = printers.map((print) => {
            return {
                _id: print?._id?.toString() ?? "",
                address: print.address,
                name: print.name,
                storeCode: print.storeCode.toString(),
                spools: print.spools.map((e) => {
                    return {
                        type: e.type,
                        enabled: e.enabled
                    }
                }),
                deleted: print.deleted
            };
        })

        const db = getDatabase();
        var ref: Reference;

        const data = await this.spoolHandler.prepareData(spool);

        if (isDevelopment) {
            ref = db.ref(enviroment).child(`${data.storeCode}`)
        } else {
            ref = db.ref(`${data.storeCode}`)
        }
        fireAndReport(Promise.resolve(ref.child(SPOOL_PATH).push(data)));
        return data;
    }

    async notifyUsers(token: string, title?: string, body?: string, data?: {[key: string]: string}): Promise<void> {
        try {
            const instance = getMessaging();
            await instance.send(this.setNotification(token, title, body, data))
        } catch (e) {
            // Token vencido (app reinstalado ou dados limpos): esperado, não é um erro do sistema
            if ((e as { code?: string })?.code === "messaging/registration-token-not-registered")
                fireAndReport(Promise.resolve(Users.updateMany({ token }, { token: "" })));
            else
                ErrorAlerts.sendDefaultAlert(e);
            return undefined;
        }
    }

    async uploadFile(data: { path?: string; data?: string; }): Promise<string> {
        const imageBuffer = Buffer.from(data.data ?? "", "base64");
        // O tipo gravado vem do conteúdo: pela extensão, um .html enviado como foto seria servido como página
        const contentType = imageType(imageBuffer);
        if (!contentType)
            throw new BadRequestError("Envie uma imagem JPG, PNG, WebP, GIF ou BMP");

        const bucket = getStorage().bucket();
        const uploadFIle = bucket.file(isDevelopment ? `development/${data.path}` : data.path ?? "");
        await uploadFIle.save(imageBuffer, { contentType });
        return getDownloadURL(uploadFIle);
    }

    private setNotification(token: string, title?: string, body?: string, data?: {[key: string]: string}) : Message {
        return {
            token: token,
            data: data,
            notification: {
                title,
                body
            },
            android: {
                priority: "high",
            },
            apns: {
                payload: {
                    aps: {
                        contentAvailable: true,
                    },
                },
                headers: {
                    "apns-push-type": "background",
                    "apns-priority": "5", // Must be `5` when `contentAvailable` is set to true.
                    "apns-topic": "io.flutter.plugins.firebase.messaging", // bundle identifier
                },
            },
        }
    }

    private handlerOrder(order: IOrder) {
        const parsedOrder : Partial<IFirebaseOrder> = {
            pedidosId: order.pedidosId,
            _id: `${order._id}`,
            firebaseToken: `${order.firebaseToken ?? ""}`,
            orderType: order.orderType,
            storeCode: `${order.storeCode}`,
            status: order.status,
            createdAt: order.createdAt?.toISOString() ?? new Date().toISOString(),
            client: {
                name: order?.client?.name ?? "",
                phoneNumber: order?.client?.phoneNumber ?? "",
                email: order?.client?.email ?? "",
                cgc: order?.client?.cgc ?? "",
            },
            userCreate: {
                username: order?.userCreate?.username ?? "Sistema"
            },
            accountDetail: {
                description: order?.accountDetail?.description ?? ""
            },
            subTotal: order?.subTotal ?? 0,
            totalProduct: order?.totalProduct ?? 0,
            deliveryTax: order?.deliveryTax ?? 0.0,
            totalTip: order?.totalTip ?? 0.0,
            products: [
                ...order.products.map((e) => {
                    return <IOrderProduct>{
                        quantity: e.quantity,
                        productName: e.productName,
                        productId: e.productId.toString(),
                        observations: e.observations,
                        orderDescription: e.orderDescription,
                        needsPreparation: e.needsPreparation,
                        setupIsFinished: e.setupIsFinished,
                        category: e.category,
                        unitPrice: e.unitPrice,
                        totalAddOnes: e.totalAddOnes ?? 0.0,
                        subTotal: e.subTotal ?? 0.0,
                        totalProduct: e.totalProduct ?? 0.0,
                        addOnes: e.addOnes?.map((a) => {
                            return {
                                addOneName: a.addOneName,
                                quantity: a.quantity,
                                name: a.name,
                                price: a.price,
                            }
                        }) ?? []
                    }
                })
            ]
        }
        return parsedOrder;
    }

    // A preparação e os nós de acompanhamento (retirada e delivery) saem depois do prazo configurado da loja
    checkPreparationOrders = async (companyId: string, days: number): Promise<void> => {
        const store = this.storeRef(companyId);
        let removed = 0;

        for (const path of [PREPARATION_PATH, WITHDRAW_PATH, DELIVERY_PATH]) {
            const ref = store.child(path);
            const old = expiredKeys((await ref.get()).val(), days);

            await Promise.all(old.map((key) => ref.child(key).remove()));
            removed += old.length;
        }

        if (removed > 0)
            this.sender.infoAlert(`Processamento de limpeza de ordens antigas finalizado`);
    }

    deleteBucketFile = async (path: string): Promise<void> => {
        try {
            const bucket = getStorage().bucket();
            const file = bucket.file(isDevelopment ? `development/${path}` : path);
            const fileExists = await file.exists();

            if (fileExists[0]) {
                await file.delete();
            }
        } catch (e) {
            console.log(e);
        }
    }

    addDeliveryOrder = async (storeCode: string, order: IDeliveryOrder): Promise<void> => {
        const db = getDatabase();

        const ref = (isDevelopment ? db.ref(enviroment).child(storeCode) : db.ref(storeCode)).child(DELIVERY_PATH);

        await ref.child(order._id!.toString()).set({
            _id: order._id!.toString(),
            storeCode: order.storeCode.toString(),
            createdAt: order.createdAt?.toISOString(),
            status: order.status,
        })
    }

    setEstablishment = async (storeCode: string, data: Partial<IEstablishments>): Promise<void> => {

        if (!data?.services) return;

        await this.establishmentEventNotify(storeCode, new Date());
    }

    
    establishmentEventNotify = async (storeCode: string, date: Date): Promise<void> => {
        const db = getDatabase();

        const ref = isDevelopment ? db.ref(enviroment).child(storeCode) : db.ref(storeCode);

        await ref.child(ESTABLISHMENT_PARAMETERS_PATH).update({
            deliveryIdEvent: date.toISOString()
        })
    }

}