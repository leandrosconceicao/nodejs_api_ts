import { DeliveryOrderDto } from "../domain/dtos/orders/delivery_orders_dto";
import {Request, Response, NextFunction} from "express";
import { IAddOne, IOrder, IOrderProduct, OrderStatus, OrderType} from "../models/Orders";
import ErrorAlerts from "../utils/errorAlerts";
import fireAndReport from "../utils/fireAndReport";
import { autoInjectable, inject } from "tsyringe";
import ICloudService, { INotification } from "../domain/interfaces/ICloudService";
import ApiResponse from "../models/base/ApiResponse";
import { IDeliveryOrder } from "../domain/types/IDeliveryOrder";
import { SpoolType } from "../domain/types/IPrinterSpool";
import IOrderRepository from "../domain/interfaces/IOrderRepository";
import IUserRepository from "../domain/interfaces/IUserRepository";
import mongoose from "mongoose";
import { IProductRepository } from "../domain/interfaces/IProductRepository";

var ObjectId = mongoose.Types.ObjectId;

@autoInjectable()
export class OrdersMiddleware {

    constructor(
        @inject("ICloudService") private readonly cloudService : ICloudService,
        @inject("IOrderRepository") private readonly orderRepository: IOrderRepository,
        @inject("IUserRepository") private readonly userRepository: IUserRepository,
        @inject("IProductRepository") private readonly productRepository: IProductRepository
    ) {}
    
    updateWithDrawMonitorBatch = (req: Request, _: Response, next: NextFunction) => {
        try {
            const data : Array<{
                isReady: boolean,
                order: IOrder
            }> = req.result;
            
            data.forEach((e) => fireAndReport(this.cloudService.addWithdrawOrder(e.order)))
    
        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        }
        next();
    }

    updateWithDrawMonitor = (req: Request, _: Response, next: NextFunction) => {
        try {
            const data : {
                isReady: boolean,
                order: IOrder
            } = req.result
    
            fireAndReport(this.cloudService.updateWithdrawOrder(data.order));
            
        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        }
        next();
    }

    removePreparation = (req: Request, _: Response, next: NextFunction) => {
        const order = req.result as IOrder;
        try {

            fireAndReport(this.cloudService.removePreparationOrder(order));

        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        }
        next();
    }

    manageWithDrawMonitor = (req: Request, _: Response, next: NextFunction) => {
        try {
            const order : IOrder = req.result;
            
            fireAndReport(this.cloudService.addWithdrawOrder(order));

        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        }
        next();
    }

    addPreparationOrder = (req: Request, _: Response, next: NextFunction) => {
        try {
            const order : IOrder = req.result;

            if (order.products.some((prod) => prod.needsPreparation)) {
                fireAndReport(this.cloudService.addPreparationOrder(order));
            }


        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        }
        next();
    }

    setOrderOnPreparation = (req: Request, res: Response, _: NextFunction) => {
        const data : {
            isReady: boolean,
            order: IOrder
        } = req.result
        try {
            if (data.isReady) {

                fireAndReport(this.cloudService.removePreparationOrder(data.order));

                if (data.order.firebaseToken) 
                    fireAndReport(this.cloudService.notifyUsers(data.order.firebaseToken, "Alerta de pedido", "pedido está pronto"))            
                
            } else {
                fireAndReport(this.cloudService.addPreparationOrder(data.order));
            }
        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        }
        ApiResponse.success(data.order).send(res);
    }

    /** Comprovante de entrega (endereço, troco, observação), além do recibo do pedido que sai no fim da rota. */
    printDeliveryReceipt = (deliveryOrder: IDeliveryOrder) =>
        this.cloudService.pushSpoolData({
            type: SpoolType.delivery,
            storeCode: deliveryOrder.storeCode.toString(),
            deliveryId: deliveryOrder._id?.toString(),
            reprint: false,
            createdAt: new Date().toISOString(),
        }).catch((e) => {
            // Loja sem impressora para entrega responde "fila não habilitada": não é falha
            if (!(e instanceof ApiResponse)) ErrorAlerts.sendDefaultAlert(e);
        });

    manageDeliveryOrder = async (req: Request, res: Response, next: NextFunction) => {
        try {
            
            let deliveryOrder : IDeliveryOrder = req.result;

            if (deliveryOrder.status === OrderStatus.accepted && deliveryOrder.orderId) {
                return ApiResponse.badRequest("Pedido já aceito").send(res);
            }

            if (deliveryOrder.status === OrderStatus.accepted) {
                
                let order: Partial<IOrder> = {
                    client: deliveryOrder.client,
                    orderType: OrderType.delivery,
                    paymentMethod: deliveryOrder.paymentMethod,
                    products: deliveryOrder.products,
                    storeCode: deliveryOrder.storeCode,
                    deliveryTax: deliveryOrder.deliveryTax,
                }

                order = await this.orderRepository.acceptDeliveryOrder(deliveryOrder._id?.toString() ?? "", order as IOrder);

                deliveryOrder.orderId = order._id;
                fireAndReport(this.cloudService.addDeliveryOrder(deliveryOrder.storeCode.toString(), deliveryOrder));
                this.printDeliveryReceipt(deliveryOrder);

                req.result = order;

                next();
                return;
            }

            // Entregue: tira o pedido da tela de preparação
            if (deliveryOrder.status === OrderStatus.finished && deliveryOrder.orderId)
                fireAndReport(this.cloudService.removePreparationOrder({ _id: deliveryOrder.orderId, storeCode: deliveryOrder.storeCode } as IOrder));

            return ApiResponse.success().send(res);
        } catch (e) {
            next(e);
        }
    }

    cancelDeliveryOrder = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const order : IOrder = req.result;
            if (order.orderType === OrderType.delivery) {
                const deliveryOrder = await this.orderRepository.getDeliveryOrderByOrderId(order._id?.toString() ?? "");
                if (deliveryOrder && deliveryOrder.status !== OrderStatus.cancelled) {
                    const cancelled = await this.orderRepository.updateDeliveryOrder(deliveryOrder.storeCode.toString(), deliveryOrder._id?.toString() ?? "", {
                        status: OrderStatus.cancelled
                    })

                    fireAndReport(this.cloudService.addDeliveryOrder(cancelled.storeCode.toString(), cancelled));
                }
            }
        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        }
        next();
    }

    cancelWithdrawOrder = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const order : IOrder = req.result;
            if (order.orderType === OrderType.withdraw) {
                order.status = OrderStatus.cancelled;
                fireAndReport(this.cloudService.updateWithdrawOrder(order));
            }
        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        }
        next();
    }

    setOrdersOnPreparatioBatch = (req: Request, res: Response, _: NextFunction) => {
        const data : Array<{
            isReady: boolean,
            order: IOrder
        }> = req.result;

        try {
            for (let i = 0; i < data.length; i++) {
                const item = data[i];

                if (item.isReady) {

                    fireAndReport(this.cloudService.removePreparationOrder(item.order));

                    if (item.order.firebaseToken) 
                        fireAndReport(this.cloudService.notifyUsers(item.order.firebaseToken, "Alerta de pedido", "pedido está pronto"))

                } else {
                    fireAndReport(this.cloudService.addPreparationOrder(item.order));
                }
            }
        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        }
        ApiResponse.success().send(res);
    }

    sendDeliveryOrderNotification = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const deliveryOrder = req.result as IDeliveryOrder;

            const users = await this.userRepository.findAll({
                storeCode: new ObjectId(deliveryOrder.storeCode.toString()),
                isActive: true,
                deleted: {
                    $in: [null, false]
                },
                token: {
                    $ne: ""
                }
            });

            if (users.length) {
                const messages = users.map((e) => {
                    const id = deliveryOrder?._id;
                    const msg : INotification = {
                        token: e.token ?? "",
                        title: "Delivery",
                        body: "Novo pedido de delivery",
                    };
                    if (id) {
                        msg.data = {
                            "id": id.toString()
                        }
                    }
                    return msg;
                })
                fireAndReport(this.cloudService.notifyMultipleUsers(messages));
            }
            
        } catch (e) {
            ErrorAlerts.sendAlert(e, req);
        } finally {
            next();
        }

    }

    sendDataToFirebase = async (req: Request, res: Response, next: NextFunction) => {
        const order = req.result as IDeliveryOrder;
        fireAndReport(this.cloudService.addDeliveryOrder(order.storeCode.toString(), order));
        // Único momento em que o código de acompanhamento é devolvido
        return ApiResponse.success(new DeliveryOrderDto(order, true)).send(res);
    }
}