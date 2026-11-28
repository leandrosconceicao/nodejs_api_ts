import { IOrder, Orders } from "../../../models/Orders";
import IOrderHandler from "../../interfaces/IOrderHandler";
import { ClientSession } from "mongoose";

export class DeliveryHandler implements IOrderHandler {
    constructor(
        private readonly order : IOrder,
        private readonly session?: ClientSession
    ) {}

    create = async (): Promise<IOrder> => {
        const [order] = await Orders.create([this.order], { session: this.session });

        const updatedOrder = await Orders.findById(order._id).session(this.session ?? null);

        return updatedOrder!;
    }


}
