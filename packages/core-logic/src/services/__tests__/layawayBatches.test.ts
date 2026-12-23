import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../database/dexieDb';
import { BatchService } from '../BatchService';
import { LayawayService } from '../LayawayService';
import { StockService } from '../StockService';

const WS = 'ws-1';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('layaway goods and batches', () => {
  it('does not take the goods twice when the stock was lowered in between', async () => {
    await db.products.add({
      id: 'p', workspace_id: WS, name: 'p', cost_price: 1, sale_price: 10, stock_quantity: 0,
      min_stock_level: 0, is_quick_key: false, age_restricted: false,
    });
    const batch = await BatchService.receive({ workspaceId: WS, productId: 'p', quantity: 5, cost: 1, addToStock: true });
    const { order } = await LayawayService.createLayawayOrder(WS, {
      customerId: 'c', userId: 'u', items: [{ productId: 'p', quantity: 2, unitPrice: 10 }], depositAmount: 4,
    });
    await StockService.adjustStock({ productId: 'p', quantityChange: -1, reason: 'damaged' });

    await LayawayService.recordPayment(order.id, 16);

    expect((await db.product_batches.get(batch.id))?.quantity).toBe(2);
    expect((await db.products.get('p'))?.stock_quantity).toBe(2);
  });

  it('leaves the batch only when the goods are handed over', async () => {
    await db.products.add({
      id: 'p', workspace_id: WS, name: 'p', cost_price: 1, sale_price: 10, stock_quantity: 0,
      min_stock_level: 0, is_quick_key: false, age_restricted: false,
    });
    const batch = await BatchService.receive({ workspaceId: WS, productId: 'p', quantity: 5, cost: 1, addToStock: true });
    const { order } = await LayawayService.createLayawayOrder(WS, {
      customerId: 'c', userId: 'u', items: [{ productId: 'p', quantity: 2, unitPrice: 10 }], depositAmount: 4,
    });
    expect((await db.product_batches.get(batch.id))?.quantity).toBe(5);

    await LayawayService.recordPayment(order.id, 16);

    expect((await db.product_batches.get(batch.id))?.quantity).toBe(3);
    expect((await db.products.get('p'))?.stock_quantity).toBe(3);
  });
});
