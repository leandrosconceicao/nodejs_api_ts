import { Establishments } from "../../../models/Establishments";
import BadRequestError from "../../../models/errors/BadRequest";
import { IOrderProduct, OrderType } from "../../../models/Orders";
import { PaymentMethods } from "../../../models/PaymentMethods";
import { AddOnes } from "../../../models/products/AddOnes";
import { Products } from "../../../models/products/Products";

/**
 * Substitui os valores enviados na requisição pelos do cadastro da loja.
 * Usar somente na criação do pedido: o aceite de um delivery preserva o preço combinado.
 */
export async function applyCatalogPrices(storeCode: string, items: IOrderProduct[], orderType: OrderType): Promise<void> {
    const [store, products] = await Promise.all([
        Establishments.findOne({ _id: storeCode, deleted: { $ne: true } }),
        Products.find({ _id: { $in: items.map((item) => item.productId) }, storeCode, isActive: true }),
    ]);

    if (!store)
        throw new BadRequestError("Estabelecimento não localizado");

    const catalog = new Map(products.map((product) => [String(product._id), product]));

    const groupIds = products.flatMap((product) => product.addOnes?.map((addOne) => addOne._id) ?? []);
    const groups = new Map(
        (await AddOnes.find({ _id: { $in: groupIds }, storeCode })).map((group) => [String(group._id), group])
    );

    for (const item of items) {
        const product = catalog.get(String(item.productId));

        if (!product)
            throw new BadRequestError(`Produto (${item.productName}) não está disponível`);

        item.unitPrice = product.preco ?? 0;

        // Taxa de serviço só existe em pedido de conta. A requisição indica se há taxa; o percentual é o da loja
        const hasTip = orderType === OrderType.account && (item.hasTipValue ?? (item.tipValue ?? 0) > 0);
        item.tipValue = hasTip ? store.tipValue ?? 0 : 0;

        // Somente os adicionais vinculados ao produto
        const linked = product.addOnes?.map((addOne) => groups.get(String(addOne._id))) ?? [];

        for (const addOne of item.addOnes ?? []) {
            const option = linked
                .filter((group) => group?.name === addOne.addOneName)
                .flatMap((group) => group!.items)
                .find((candidate) => candidate.name === addOne.name);

            if (!option)
                throw new BadRequestError(`Adicional (${addOne.name}) não está disponível`);

            addOne.price = option.price ?? 0;
        }
    }
}

export async function assertStorePaymentMethod(storeCode: string, paymentMethod?: unknown): Promise<void> {
    if (!paymentMethod) return;

    if (!await PaymentMethods.exists({ _id: String(paymentMethod), storeCode, deleted: null, enabled: { $ne: false } }))
        throw new BadRequestError("Forma de pagamento desativada ou não localizada");
}
