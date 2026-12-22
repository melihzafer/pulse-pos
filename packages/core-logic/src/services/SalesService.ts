import { db, LocalSale, LocalStockMovement, PayItForwardItem } from '../database/dexieDb';
import type { CartItem, PaymentMethod, SaleItem, SalePayment } from '../types';

export interface CompleteSaleInput {
  workspaceId: string;
  items: CartItem[];
  paymentMethod: PaymentMethod;
  payments?: SalePayment[];
  userId?: string;
  customerId?: string;
  /** Part of the total paid from the customer's store credit. */
  storeCredit?: number;
}

export interface CompletedSale {
  sale: LocalSale & { items: SaleItem[] };
  /** Stock left after the sale, for low-stock warnings. */
  stock: Array<{ productId: string; name: string; quantity: number }>;
}

const toCents = (amount: number) => Math.round(amount * 100) / 100;

export const SalesService = {
  /**
   * Stores a paid cart: the sale, its items, one stock movement per item, the new
   * stock levels, and store credit / pay-it-forward changes. Everything is written
   * in one transaction. If any part fails nothing is stored and the error is thrown.
   */
  async completeSale(input: CompleteSaleInput): Promise<CompletedSale> {
    const { workspaceId, items, paymentMethod, payments, userId, customerId, storeCredit = 0 } = input;
    if (items.length === 0) throw new Error('Cannot complete a sale without items');

    const saleId = crypto.randomUUID();
    const now = new Date().toISOString();

    const saleItems: SaleItem[] = items.map(item => ({
      id: crypto.randomUUID(),
      sale_id: saleId,
      product_id: item.product.id,
      product_name_snapshot: item.product.name,
      cost_snapshot: item.product.cost_price ?? 0,
      price_snapshot: item.priceOverride ?? item.product.sale_price,
      quantity: item.quantity,
      discount: item.discount,
    }));

    const sale: CompletedSale['sale'] = {
      id: saleId,
      workspace_id: workspaceId,
      user_id: userId,
      customer_id: customerId,
      total_amount: toCents(items.reduce((sum, item) => sum + item.subtotal, 0)),
      payment_method: paymentMethod,
      payments,
      status: 'completed',
      created_at: now,
      synced_at: '', // pending, see syncService
      items: saleItems,
      _synced: false,
      _dirty: true,
    };

    const tables = [
      db.sales, db.sale_items, db.stock_movements, db.products,
      db.pay_it_forward, db.customers, db.credit_transactions,
    ];
    const stock = await db.transaction('rw', tables, async () => {
      await db.sales.add(sale);
      await db.sale_items.bulkAdd(saleItems.map(item => ({ ...item, _synced: false })));
      const levels = await moveStock(saleItems, saleId, workspaceId, now);
      await updatePayItForward(items, customerId, now);
      if (storeCredit > 0) await spendStoreCredit(storeCredit, customerId, saleId, workspaceId, now);
      return levels;
    });

    return { sale, stock };
  },
};

/** Lines without a stocked product, such as a sold gift card, have no stock to move. */
async function moveStock(
  items: SaleItem[], saleId: string, workspaceId: string, now: string,
): Promise<CompletedSale['stock']> {
  const levels = new Map<string, CompletedSale['stock'][number]>();
  for (const item of items) {
    const product = await db.products.get(item.product_id);
    if (!product) continue;

    const movement: LocalStockMovement = {
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      product_id: product.id,
      quantity_change: -item.quantity,
      reason: 'sale',
      reference_id: saleId,
      created_at: now,
      synced_at: '',
      _synced: false,
    };
    const quantity = (product.stock_quantity ?? 0) - item.quantity;
    await db.stock_movements.add(movement);
    await db.products.update(product.id, {
      stock_quantity: quantity, updated_at: now, _synced: false, _dirty: true,
    });
    levels.set(product.id, { productId: product.id, name: product.name, quantity });
  }
  return [...levels.values()];
}

async function updatePayItForward(items: CartItem[], customerId: string | undefined, now: string) {
  const donated: PayItForwardItem[] = items
    .filter(item => item.isPayItForward)
    .flatMap(item => Array.from({ length: item.quantity }, () => ({
      id: crypto.randomUUID(),
      product_id: item.product.id,
      product_name: item.product.name,
      price: item.product.sale_price,
      status: 'available' as const,
      created_at: now,
      customer_id: customerId,
      _dirty: true,
    })));
  if (donated.length > 0) await db.pay_it_forward.bulkAdd(donated);

  for (const { redeemedFromPifId } of items) {
    if (!redeemedFromPifId) continue;
    await db.pay_it_forward.update(redeemedFromPifId, { status: 'redeemed', redeemed_at: now, _dirty: true });
  }
}

async function spendStoreCredit(
  amount: number, customerId: string | undefined, saleId: string, workspaceId: string, now: string,
) {
  const customer = customerId ? await db.customers.get(customerId) : undefined;
  const balance = toCents((customer?.credit_balance ?? 0) - amount);
  if (!customer || balance < 0) throw new Error('Not enough store credit');

  await db.credit_transactions.add({
    id: crypto.randomUUID(),
    workspace_id: workspaceId,
    customer_id: customer.id,
    type: 'redeemed',
    amount,
    balance_after: balance,
    reason: 'Applied to purchase',
    reference_id: saleId,
    created_at: now,
    _synced: false,
  });
  await db.customers.update(customer.id, { credit_balance: balance, _synced: false, _dirty: true });
}
