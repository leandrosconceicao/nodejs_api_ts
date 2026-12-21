import { IOrder, Orders } from "../../../models/Orders";
import { Products } from "../../../models/products/Products";
import { Users } from "../../../models/Users";
import { DateQuery } from "../../../utils/PeriodQuery";

const cents = (value: number) => parseFloat(value.toFixed(2));

const byTotal = (a: { total: number }, b: { total: number }) => b.total - a.total;

// Só o necessário para os virtuais de valor (subTotal, totalProduct e totalTip)
const VALUE_FIELDS = "discount deliveryTax products.productId products.productName products.quantity products.unitPrice products.tipValue products.addOnes";

const findOrders = (storeCode: string, period: DateQuery, fields = ""): Promise<IOrder[]> =>
    Orders.find({ storeCode, createdAt: period, status: { $ne: "cancelled" } }).select(`${VALUE_FIELDS} ${fields}`.trim()).exec();

/**
 * O que foi vendido no período, do maior total para o menor, a partir dos pedidos: inclui produtos desativados.
 * Mesma conta do pedido: o desconto incide sobre os produtos, não sobre a taxa de serviço. A entrega fica de fora.
 */
export async function salesByProducts(storeCode: string, period: DateQuery, category?: string) {
    const [orders, catalog] = await Promise.all([
        findOrders(storeCode, period),
        Products.find(category ? { storeCode, category } : { storeCode }, { produto: 1 }),
    ]);
    const names = new Map(catalog.map((product) => [String(product._id), product.produto]));
    const sold = new Map<string, { product: string, quantity: number, total: number }>();

    for (const order of orders) {
        for (const item of order.products) {
            const id = String(item.productId);

            if (category && !names.has(id)) continue;

            const line = sold.get(id) ?? { product: names.get(id) || item.productName || "Produto sem nome", quantity: 0, total: 0 };
            line.quantity += item.quantity;
            line.total += (item.subTotal ?? 0) - (item.totalProduct ?? 0) * (order.discount ?? 0);
            sold.set(id, line);
        }
    }

    const details = [...sold.values()];

    return {
        totalSale: cents(details.reduce((sum, line) => sum + line.total, 0)),
        details: details
            .map((line) => ({ ...line, quantity: parseFloat(line.quantity.toFixed(3)), total: cents(line.total) }))
            .sort(byTotal),
    };
}

/** Quem vendeu no período, do maior total para o menor, inclusive usuários excluídos. `_id` nulo: pedido sem vendedor. */
export async function salesBySellers(storeCode: string, period: DateQuery) {
    const orders = await findOrders(storeCode, period, "createdBy");
    const sellers = new Map<string | null, { orders: number, total: number }>();

    for (const order of orders) {
        const id = order.createdBy ? String(order.createdBy) : null;
        const seller = sellers.get(id) ?? { orders: 0, total: 0 };
        seller.orders++;
        seller.total += order.subTotal ?? 0;
        sellers.set(id, seller);
    }

    const users = await Users.find({ _id: { $in: [...sellers.keys()].filter((id) => id) } }, { username: 1, deleted: 1 });
    const byId = new Map(users.map((user) => [String(user._id), user]));

    return [...sellers]
        .map(([_id, seller]) => ({
            _id,
            name: _id ? byId.get(_id)?.username : undefined,
            deleted: !!_id && !!byId.get(_id)?.deleted,
            orders: seller.orders,
            total: cents(seller.total),
        }))
        .sort(byTotal);
}
