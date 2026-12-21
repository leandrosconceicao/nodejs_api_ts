import MongoId from "../../../models/custom_types/mongoose_types";
import { OrderStatus, IOrderProduct } from "../../../models/Orders";
import { IDeliveryOrder } from "../../../domain/types/IDeliveryOrder";
import { ClientDto } from "../client/client_dto";
import { EstablishmentResponseDto } from "../establishment/establishment_dto";

export class DeliveryOrderDto {
    _id?: string | MongoId;
    deliveryDistrictId: string | MongoId;
    deliveryTax?: number;
    subTotal?: number;
    orderId?: string | MongoId;
    storeCode: string | MongoId;
    createdAt?: Date;
    /** Última mudança (status): o app mostra o tempo em cada etapa e "atualizado às". */
    updatedAt?: Date;
    /** Número do pedido real, criado no aceite. */
    pedidosId?: number;
    client: ClientDto;
    status: OrderStatus;
    paymentMethod: string;
    paymentMethodDetail?: any;
    products: IOrderProduct[];
    totalProduct?: number;
    observation?: string;
    changeFor?: number;
    denialReason?: string;
    trackingToken?: string;

    /** O código de acompanhamento só é incluído na resposta da criação do pedido. */
    constructor(order: IDeliveryOrder, includeTrackingToken = false) {
        if (includeTrackingToken) this.trackingToken = order.trackingToken;
        this._id = order._id;
        this.deliveryDistrictId = order.deliveryDistrictId;
        this.deliveryTax = order.deliveryTax;
        this.subTotal = order.subTotal;
        this.orderId = order.orderId;
        this.storeCode = order.storeCode;
        this.createdAt = order.createdAt;
        this.updatedAt = order.updatedAt;
        this.client = new ClientDto(order.client);
        this.status = order.status;
        this.paymentMethod = order.paymentMethod;
        this.paymentMethodDetail = order.paymentMethodDetail;
        this.products = order.products;
        this.totalProduct = order.totalProduct;
        this.observation = order.observation;
        this.changeFor = order.changeFor;
        this.denialReason = order.denialReason;
    }

    /** Para a lista da equipe: sem os produtos (o card não usa; o detalhe é buscado pelo ID). */
    static toSummaryList(orders: IDeliveryOrder[]) {
        return orders.map((e) => Object.assign(new DeliveryOrderDto(e), { products: [] }))
    }

    static toList(orders: IDeliveryOrder[]) {
        return orders.map((e) => new DeliveryOrderDto(e))
    }
}