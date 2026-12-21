import mongoose from "mongoose";
import { clientBasicInfoSchema } from "../Clients";
import orders_products_schema from "./orders_products";
import { IDeliveryOrder } from "../../domain/types/IDeliveryOrder";

var ObjectId = mongoose.Types.ObjectId;

const deliveryOrdersSchema = new mongoose.Schema({
    orderId: {
      type: ObjectId,
      ref: "orders",
    },
    storeCode: {
        type: ObjectId,
        ref: "establishments",
        required: [true, "Parametro (storeCode) é obrigatório"]
    },
    client: clientBasicInfoSchema,
    deliveryTax: Number,
    deliveryDistrictId: ObjectId,
    // Código secreto do acompanhamento do cliente: só é devolvido ao criar o pedido
    trackingToken: { type: String, select: false },
    status: {
        type: String,
        default: 'pending',
        enum: {
            values: ["pending", "accepted", "cancelled", "onTheWay", "finished", "preparation", "denied"],
            message: "O status {VALUE} não é um valor permitido"
        }
    },
    observation: String,
    // Valor em dinheiro para o qual o entregador deve levar troco
    changeFor: Number,
    // Motivo informado pela loja ao recusar
    denialReason: String,
    paymentMethod: {
        required: [true, "Parametro (paymentMethod) é obrigatório"],
        type: ObjectId,
        ref: "paymentMethods",
    },
    products: {
        type: [
          orders_products_schema,
        ],
        validate: {
          validator: function (data: Array<any>) {
            return data.length;
          },
          message: ""
        }
      },
}, {
    timestamps: true
})

deliveryOrdersSchema.virtual('paymentMethodDetail', {
  justOne: true,
  ref: "paymentMethods",
  localField: 'paymentMethod',
  foreignField: "_id"
});

deliveryOrdersSchema.virtual("totalProduct")
  .get(function() {
    const total = this.products.reduce((a, b) => a + (b.totalProduct ?? 0.0), 0.0)
    return total;
  })

deliveryOrdersSchema.virtual('subTotal')
  .get(function () {
    const total = this.products.reduce((a, b) => a + (b.subTotal ?? 0.0), 0.0) + (this.deliveryTax ?? 0.0);
    return total;
  })

deliveryOrdersSchema.set('toObject', { virtuals: true });
deliveryOrdersSchema.set('toJSON', { virtuals: true });

deliveryOrdersSchema.index({ storeCode: 1, createdAt: -1 });
deliveryOrdersSchema.index({ orderId: 1 });

export const DeliveryOrders = mongoose.model<IDeliveryOrder>('deliveryOrders', deliveryOrdersSchema)