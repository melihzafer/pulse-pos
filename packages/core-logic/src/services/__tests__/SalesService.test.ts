import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, LocalProduct } from '../../database/dexieDb';
import type { CartItem, Product } from '../../types';
import { SalesService } from '../SalesService';
import { StockService } from '../StockService';

const WS = 'ws-1';
const product = (id: string, over: Partial<LocalProduct> = {}): LocalProduct => ({
  id, workspace_id: WS, name: `Product ${id}`, cost_price: 1, sale_price: 2.5, stock_quantity: 10,
  min_stock_level: 5, is_quick_key: false, age_restricted: false, ...over,
});
const line = (p: Product, quantity: number, over: Partial<CartItem> = {}): CartItem => ({
  id: crypto.randomUUID(), product: p, quantity, subtotal: quantity * p.sale_price, ...over,
});
const cola = product('cola');
const water = product('water', { sale_price: 0.8 });
const sell = (items: CartItem[], over = {}) =>
  SalesService.completeSale({
    workspaceId: WS, items, userId: 'u1',
    payments: [{ method: 'cash', amount: items.reduce((sum, i) => sum + i.subtotal, 0) }], ...over,
  });
const counts = async () => ({
  sales: await db.sales.count(), items: await db.sale_items.count(), movements: await db.stock_movements.count(),
});

/** Makes the second write to a table throw inside Dexie. Returns the undo function. */
function failSecondWrite(table: 'sale_items' | 'stock_movements' | 'products', failAt = 2) {
  let writes = 0;
  const hook = () => { if (++writes === failAt) throw new Error('disk full'); };
  const event = table === 'products' ? 'updating' : 'creating';
  (db[table] as any).hook(event, hook);
  return () => (db[table] as any).hook(event).unsubscribe(hook);
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.products.bulkAdd([cola, water]);
});

describe('completeSale', () => {
  it('stores the sale, its items, the movements and the new stock', async () => {
    const { sale, stock } = await sell([line(cola, 2), line(water, 3)]);

    expect(await db.sales.get(sale.id)).toMatchObject({
      workspace_id: WS, user_id: 'u1', total_amount: 7.4, status: 'completed', synced_at: '', _synced: false, _dirty: true,
    });
    const items = await db.sale_items.where('sale_id').equals(sale.id).toArray();
    expect(items.map(i => [i.product_id, i.quantity, i.price_snapshot]).sort()).toEqual([['cola', 2, 2.5], ['water', 3, 0.8]]);
    expect(sale.items.every(i => i.sale_id === sale.id)).toBe(true);
    const movements = await db.stock_movements.toArray();
    expect(movements.map(m => [m.product_id, m.quantity_change, m.reason, m.reference_id, m.synced_at]).sort())
      .toEqual([['cola', -2, 'sale', sale.id, ''], ['water', -3, 'sale', sale.id, '']]);
    expect((await db.products.get('cola'))?.stock_quantity).toBe(8);
    expect(stock).toContainEqual({ productId: 'water', name: 'Product water', quantity: 7 });
  });

  it('is found by the queries of the sync service, Z-report and dashboard', async () => {
    const { sale } = await sell([line(cola, 1)]);
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(); end.setHours(23, 59, 59, 999);
    expect(await db.sales.where('synced_at').equals('').primaryKeys()).toEqual([sale.id]);
    expect(await db.stock_movements.where('synced_at').equals('').count()).toBe(1);
    expect(await db.sales.where('created_at').between(start.toISOString(), end.toISOString()).primaryKeys()).toEqual([sale.id]);
    expect(await db.sales.where('workspace_id').equals(WS).primaryKeys()).toEqual([sale.id]);
  });

  it.each(['sale_items', 'stock_movements', 'products'] as const)('stores nothing when writing %s fails', async table => {
    // The second row fails, after the first was already written
    const stop = failSecondWrite(table);
    await expect(sell([line(cola, 2), line(water, 1)])).rejects.toThrow('disk full');
    stop();
    expect(await counts()).toEqual({ sales: 0, items: 0, movements: 0 });
    expect((await db.products.get('cola'))?.stock_quantity).toBe(10);
  });

  it('uses the stored stock level, also for parallel sales and repeated products', async () => {
    await Promise.all([sell([line(cola, 1), line(cola, 2, { priceOverride: 1 })]), sell([line(cola, 1)])]);
    expect((await db.products.get('cola'))?.stock_quantity).toBe(6);
    expect((await counts()).movements).toBe(3);
  });

  it('records the price that was really charged', async () => {
    const { sale } = await sell([line(cola, 2, { priceOverride: 1, subtotal: 1.8, discount: 0.2 })]);
    expect(sale.total_amount).toBe(1.8);
    expect(sale.items[0]).toMatchObject({ price_snapshot: 1, discount: 0.2 });
  });

  it('sells a gift card without a stock movement', async () => {
    const { sale, stock } = await sell([line(product('giftcard-1', { sale_price: 50 }), 1, { giftCard: { number: 'GC1', amount: 50 } })]);
    expect(sale.total_amount).toBe(50);
    expect(await counts()).toEqual({ sales: 1, items: 1, movements: 0 });
    expect(stock).toEqual([]);
  });

  it('spends store credit with the sale and refuses more than the balance', async () => {
    await db.customers.add({
      id: 'c1', workspace_id: WS, name: 'Ann', points: 0, tier: 'bronze', total_spent: 0, visit_count: 0, tags: [], credit_balance: 2,
    });
    await sell([line(cola, 1)], { customerId: 'c1', payments: [{ method: 'store_credit', amount: 1.5 }, { method: 'cash', amount: 1 }] });
    expect((await db.customers.get('c1'))?.credit_balance).toBe(0.5);
    expect(await db.credit_transactions.count()).toBe(1);
    await expect(sell([line(cola, 1)], { customerId: 'c1', payments: [{ method: 'store_credit', amount: 2.5 }] })).rejects.toThrow('STORE_CREDIT_TOO_LOW');
    expect((await counts()).sales).toBe(1);
    expect((await db.customers.get('c1'))?.credit_balance).toBe(0.5);
  });

  it('updates the pay-it-forward pool', async () => {
    await sell([line(cola, 2, { isPayItForward: true })]);
    const [first] = await db.pay_it_forward.where('status').equals('available').toArray();
    await sell([line(cola, 1, { redeemedFromPifId: first!.id, priceOverride: 0, subtotal: 0 })]);
    expect(await db.pay_it_forward.where('status').equals('available').count()).toBe(1);
  });

  it('refuses an empty cart', async () => {
    await expect(sell([])).rejects.toThrow('EMPTY_CART');
  });
});

describe('adjustStock', () => {
  it('writes the movement and the product together', async () => {
    expect(await StockService.adjustStock({ productId: 'cola', quantityChange: -4, reason: 'damaged', notes: 'fell' })).toBe(6);
    expect((await db.products.get('cola'))?.stock_quantity).toBe(6);
    expect(await db.stock_movements.toArray()).toMatchObject([
      { product_id: 'cola', quantity_change: -4, reason: 'correction', adjustment_reason: 'damaged', synced_at: '' },
    ]);
  });

  it('stores nothing when the stock would go below zero or the product write fails', async () => {
    await expect(StockService.adjustStock({ productId: 'cola', quantityChange: -11, reason: 'theft' })).rejects.toThrow('below 0');
    const stop = failSecondWrite('products', 1);
    await expect(StockService.adjustStock({ productId: 'cola', quantityChange: 1, reason: 'other' })).rejects.toThrow('disk full');
    stop();
    expect((await counts()).movements).toBe(0);
  });
});
