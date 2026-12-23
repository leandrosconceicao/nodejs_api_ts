import mongoose from "mongoose";
import {z} from "zod";
import orders_products_schema from "./orders/orders_products";
import { clientBasicInfoSchema, IClientBasicInfo } from "./Clients";
import { idValidation } from "../utils/defaultValidations";
import MongoId from "./custom_types/mongoose_types";
import { IUsers } from "./Users";
import { IAccount } from "./Accounts";
import { IEstablishments } from "./Establishments";
import { IPayment } from "./Payments";
import { DateQuery } from "../utils/PeriodQuery";
import { nextOrderNumber } from "./Counters";
import { IDeliveryOrder } from "../domain/types/IDeliveryOrder";
var ObjectId = mongoose.Types.ObjectId;

enum OrderType {
  frontdesk = 'frontDesk', 
  account = 'account',
  delivery = 'delivery',
  withdraw = 'withdraw'
}

const orderSchema = new mongoose.Schema({
  pedidosId: { type: Number },
  firebaseToken: {type: String},
  accountId: {
    type: ObjectId, ref: "accounts",
  },
  deliveryTax: {
    type: Number,
  },
  discount: { 
    type: Number,
    default: 0.0,
    validate: {
      validator: function (data: number) {
        return data >= 0 && data <= 100;
      },
      message: "O valor do desconto não pode ultrapassar 100%"
    }
  },
  updated_by: { type: ObjectId, ref: "users"},
  // Quem aplicou (ou retirou) o desconto por último; updated_by muda a cada alteração do pedido
  discountBy: { type: ObjectId, ref: "users"},
  orderType: {
    type: String,
    default: 'frontDesk',
    enum: {
      values: ['frontDesk', 'account', 'delivery', 'withdraw'],
      message: "O tipo {VALUE} não é um valor permitido"
    }
  },
  status: {
    type: String,
    default: "pending",
    enum: {
      values: ['pending', 'cancelled', 'finished', 'onTheWay'],
      message: "o status {VALUE} não é um valor permitido"
    }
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
  client: {
    type: clientBasicInfoSchema
  },
  createdBy: {
    type: ObjectId, ref: "users",
  },
  storeCode: {type: ObjectId, ref: "establishments" , required: [true, "Parametro (storeCode) é obrigatório"]},
  paymentMethod: {
    type: ObjectId,
    ref: "paymentMethods",
  },
}, {
  timestamps: true
});

orderSchema.pre("save", function() {
  if (this.discount) {
    this.discount = this.discount / 100;
  }
})

// Fica fora da transação do pedido: evita conflito entre pedidos simultâneos,
// ao custo de um número sem uso se a gravação falhar
orderSchema.pre("save", async function () {
  if (this.isNew)
    this.pedidosId = await nextOrderNumber(this.storeCode);
})

// Listagens e relatórios por loja e período; pedidos de uma conta
orderSchema.index({ storeCode: 1, createdAt: -1 });
orderSchema.index({ accountId: 1 });

orderSchema.virtual("userCreate", {
  ref: 'users',
  localField: 'createdBy',
  foreignField: '_id',
  justOne: true
})

orderSchema.virtual("accountDetail", {
  ref: 'accounts',
  localField: 'accountId',
  foreignField: '_id',
  justOne: true
})

orderSchema.virtual("storeCodeDetail", {
  ref: 'establishments',
  localField: 'storeCode',
  foreignField: '_id',
  justOne: true
})

orderSchema.virtual("paymentMethodDetail", {
  ref: 'paymentMethods',
  localField: 'paymentMethod',
  foreignField: '_id',
  justOne: true
})

orderSchema.virtual("paymentDetail", {
  ref: 'payments',
  localField: '_id',
  foreignField: 'orderId',
  justOne: true
})

orderSchema.virtual("totalTip").get(function() {
  const tot = this.products.reduce((a, b) => a + ((b.tipValue ?? 0) * (b.totalProduct ?? 0)), 0.0);
  return parseFloat(tot.toFixed(2));
});

orderSchema.virtual("subTotal")
  .get(function() {
    const total = this.products.reduce((a, b) => a + (b.subTotal ?? 0.0), 0.0)
    const totalProd = this.products.reduce((a, b) => a + (b.totalProduct ?? 0.0), 0.0)
    const totMinusDiscount = total - (totalProd * this.discount);
    return parseFloat((totMinusDiscount + (this.deliveryTax ?? 0.0)).toFixed(2));
  })

orderSchema.virtual("totalProduct")
  .get(function() {
    const total = this.products.reduce((a, b) => a + (b.totalProduct ?? 0.0), 0.0)
    return total;
  })

orderSchema.set('toObject', { virtuals: true });
orderSchema.set('toJSON', { virtuals: true });

const orderProductValidation = z.object({
  quantity: z.number().positive(),
  productName: z.string().optional(),
  productId: idValidation,
  orderDescription: z.string().optional(),
  category: z.string().optional(),
  needsPreparation: z.boolean().optional(),
  setupIsFinished: z.boolean().optional(),
  observations: z.string().default(""),
  unitPrice: z.number(),
  tipValue: z.number().optional(),
  hasTipValue: z.boolean().optional(),
  addOnes: z.array(z.object({
      addOneName: z.string(),
      quantity: z.number().positive(),
      price: z.number(),
      name: z.string(),
  }).optional()).optional()
});

const orderValidation = z.object({
  pedidosId: z.number().optional(),
  firebaseToken: z.string().optional(),
  accountId: idValidation.optional(),
  updated_by: idValidation.optional(),
  orderType: z.nativeEnum(OrderType).default(OrderType.frontdesk),
  status: z.enum(['pending', 'cancelled', 'finished', 'onTheWay']).default("pending"),
  discount: z.number().nonnegative({
    message: "Informe um valor entre 0 e 100"
}).max(100, { message: "Informe um valor entre 0 e 100" }).default(0.0),
  products: z.array(orderProductValidation).nonempty(),
  client: z.object({
    cgc: z.string().optional(),
    name: z.string().optional(),
    email: z.string().optional(),
    phoneNumber: z.string().optional(),
    address: z.string().optional(),
    city: z.string().optional(),
    complement: z.string().optional(),
    district: z.string().optional(),
    number: z.string().optional(),
    state: z.string().optional(),
    zipCode: z.string().optional()
  }),
  createdBy: idValidation.optional(),
  storeCode: idValidation,
  paymentMethod: idValidation.optional(),
});

enum OrderStatus {
  accepted = "accepted",
  pending = 'pending', 
  cancelled = 'cancelled', 
  finished = 'finished', 
  onTheWay = 'onTheWay',
  preparation = "preparation",
  denied = "denied"
}

interface IOrderSearchQuery {
  isPreparation?: boolean,
  orderType?: Array<string> | object,
  createdAt: DateQuery,
  accountId?: any,
  status?: Array<String> | object,
  createdBy?: any,
  accepted?: boolean,
  storeCode: any,
  products?: any,
  _id?: any,
  pedidosId?: number
}

interface IOrderProduct {
  quantity: number,
  productName?: string,
  productId: string | MongoId,
  orderDescription?: string,
  observations: string,
  category?: string,
  needsPreparation?: boolean,
  setupIsFinished?: boolean,
  unitPrice: number,
  tipValue?: number,
  hasTipValue?: boolean,
  subTotal?: number,
  totalProduct?: number,
  totalAddOnes?: number,
  totalTip?: number,
  addOnes?: Array<IAddOne>,
  thumbnail?: string
}

interface IAddOne {
  _id?: any,
  addOneName: string,
  quantity: number,
  price: number,
  name: string,
}

interface IOrder {
  _id?: string | MongoId,
  pedidosId?: number,
  firebaseToken?: string,
  accountId: string | MongoId,
  deliveryTax?: number,
  orderType?: OrderType,
  accepted?: boolean,
  discount?: number,
  status?: OrderStatus,
  products: Array<IOrderProduct>,
  client?: IClientBasicInfo,
  createdBy?: string | MongoId,
  updatedBy?: string | MongoId,
  discountBy?: string | MongoId,
  storeCode: string | MongoId,
  paymentMethod: string | MongoId,
  paymentMethodDetail?: { _id?: string | MongoId, description?: string },
  createdAt?: Date,
  userCreate?: IUsers,
  accountDetail?: IAccount, 
  storeCodeDetail?: IEstablishments,
  paymentDetail?: IPayment
  subTotal?: number,
  totalProduct?: number,
  totalTip?: number
}

interface IFirebaseOrder {
  _id: string,
  pedidosId?: number,
  firebaseToken?: string,
  deliveryTax?: number,
  accountId: string,
  orderType?: OrderType,
  accepted?: boolean,
  discount?: number,
  status?: OrderStatus,
  products: Array<Partial<IOrderProduct>>,
  client?: IClientBasicInfo,
  createdBy?: string,
  updatedBy?: string,
  storeCode: string,
  paymentMethod: string,
  createdAt?: string,
  createDate?: string,
  userCreate?: Partial<IUsers>,
  accountDetail?: Partial<IAccount>, 
  storeCodeDetail?: Partial<IEstablishments>
  subTotal?: number,
  totalProduct?: number,
  totalTip?: number
}

const Orders = mongoose.model<IOrder>("orders", orderSchema);

export interface IClientOrders {
  orders: IOrder[],
  delivery: IDeliveryOrder[]
}

export {Orders, orderSchema, orderValidation, orderProductValidation, IOrder, IFirebaseOrder, OrderType, OrderStatus, IOrderProduct, IAddOne, IOrderSearchQuery};