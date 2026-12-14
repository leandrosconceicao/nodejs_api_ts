import { IOrder, IOrderSearchQuery } from "../../models/Orders";
import { IDeliveryOrder, IDeliveryOrderAggregated, ISearchDeliveryOrder } from "../types/IDeliveryOrder";

export default interface IOrderRepository {

    findOne(id: string) : Promise<IOrder>;

    findAll(query: Partial<IOrderSearchQuery>) : Promise<Array<IOrder>>;

    delete(id: string, updatedById: string) : Promise<IOrder | null>;

    setPreparation(id: string, updateById: string, isReady: boolean) : Promise<IOrder>;

    setPreparationBatch(updateById: string, orders: {id: string, isReady: boolean}[]) : Promise<{order: IOrder | null, isReady: boolean}[]>

    changeSeller(orderId: string, userIdTo: string, updatedById: string) : Promise<IOrder | null>;

    applyDiscount(orderId: string, discount: number, updatedById: string) : Promise<IOrder | null>;

    getOrdersFromAccount(accountId: string) : Promise<Array<IOrder>>;

    createOrder(data: IOrder): Promise<IOrder>

    acceptDeliveryOrder(deliveryOrderId: string, data: IOrder): Promise<IOrder>;

    manageTipValue(storeCode: string, accountId: string, enabledTip: boolean) : Promise<void>;

    requestDeliveryOrder(order: IDeliveryOrder) : Promise<IDeliveryOrder>;

    /** Pedidos do filtro só com o que o resumo usa. */
    forSummary(filter: object): Promise<Array<IOrder>>;
    /** Número (`pedidosId`) do pedido real; o do delivery só existe depois do aceite. */
    orderNumberOf(orderId: string): Promise<number | undefined>;
    getDeliveryOrderById(storeCode: string, id: string) : Promise<IDeliveryOrder>;

    getDeliveryOrders(storeCode: string, query: Partial<ISearchDeliveryOrder>) : Promise<IDeliveryOrderAggregated[]>;

    getDeliveryOrderByOrderId(orderId: string) : Promise<IDeliveryOrder | null>;

    /** Cancela os pedidos de delivery pendentes há mais de 30 minutos (de um pedido, se informado) e devolve os cancelados. */
    expireDeliveryOrders(storeCode: string, id?: string, now?: Date) : Promise<IDeliveryOrder[]>;
    hasDeliveryTrackingToken(storeCode: string, id: string, token: string) : Promise<boolean>;
    updateDeliveryOrder(storeCode: string, id: string, data: Partial<IDeliveryOrder>, userId?: string) : Promise<IDeliveryOrder>;
}