import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { db, LocalProduct, LocalProductVariant } from '../../database/dexieDb';
import type { CartItem } from '../../types';
import { ReturnService } from '../ReturnService';
import { SalesService } from '../SalesService';
import type { StockMovementRecord } from '../StockService';

const WS = 'ws-1';
const shirt: LocalProduct = {
  id: 'shirt', workspace_id: WS, name: 'Shirt', cost_price: 5, sale_price: 10, stock_quantity: 7,
  min_stock_level: 1, is_quick_key: false, age_restricted: false,
};
const large: LocalProductVariant = {
  id: 'shirt-large', workspace_id: WS, product_id: shirt.id, name: 'Large', attributes: { size: 'L' },
  cost_price: 5, sale_price: 12, stock_quantity: 4, min_stock_level: 1, is_active: true,
};

/** Read straight from the table, so what is asserted is what Dexie really stored. */
const movements = async () => (await db.stock_movements.toArray()) as StockMovementRecord[];
const variantStock = async () => (await db.product_variants.get(large.id))?.stock_quantity;
const productStock = async () => (await db.products.get(shirt.id))?.stock_quantity;

const cartLine = (over: Partial<CartItem> = {}): CartItem => ({
  id: crypto.randomUUID(), product: shirt, quantity: 2, subtotal: 20,
  variant: { id: large.id, name: large.name }, ...over,
});
const sell = (items: CartItem[]) => SalesService.completeSale({
  workspaceId: WS, items, userId: 'u1',
  payments: [{ method: 'cash', amount: items.reduce((sum, item) => sum + item.subtotal, 0) }],
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.products.add(shirt);
  await db.product_variants.add(large);
});

describe('stock movements of a variant', () => {
  it('stores the variant on the movement of a sale and takes the stock from the variant', async () => {
    const { sale } = await sell([cartLine()]);

    expect(sale.items[0].variant_id).toBe(large.id);
    const [movement, ...rest] = await movements();
    expect(rest).toEqual([]);
    expect(movement).toMatchObject({
      product_id: shirt.id, variant_id: large.id, quantity_change: -2, reason: 'sale', reference_id: sale.id,
    });
    expect(await variantStock()).toBe(2);
    expect(await productStock()).toBe(7); // the product itself keeps what its variants do not hold
  });

  it('stores the variant on the movement of a return and puts the stock back on the variant', async () => {
    const { sale } = await sell([cartLine()]);
    const [line] = sale.items;

    const record = await ReturnService.refundSale({
      saleId: sale.id, lines: [{ saleItemId: line.id, quantity: 2, restock: true }],
      method: 'cash', reason: 'changed_mind', userId: 'u1',
    });

    const returned = (await movements()).filter(m => m.reason === 'return');
    expect(returned).toHaveLength(1);
    expect(returned[0]).toMatchObject({
      product_id: shirt.id, variant_id: large.id, quantity_change: 2, reason: 'return', reference_id: record.id,
    });
    expect(await variantStock()).toBe(4);
    expect(await productStock()).toBe(7);
  });

  it('leaves a line without a variant without one', async () => {
    const { sale } = await sell([cartLine({ variant: undefined })]);

    expect(sale.items[0].variant_id).toBeUndefined();
    const [movement] = await movements();
    expect(movement.variant_id).toBeUndefined();
    expect(movement).toMatchObject({ product_id: shirt.id, quantity_change: -2, reason: 'sale' });
    expect(await productStock()).toBe(5);
    expect(await variantStock()).toBe(4);
  });
});
