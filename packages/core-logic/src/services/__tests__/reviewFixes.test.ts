import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../database/dexieDb';
import { BatchService } from '../BatchService';
import { LayawayService } from '../LayawayService';
import { ReturnService } from '../ReturnService';
import { SalesService } from '../SalesService';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

it('asks at least one cent as a deposit', () => {
  expect(LayawayService.minimumDeposit(0.02)).toBe(0.01);
  expect(LayawayService.minimumDeposit(100)).toBe(20);
});

it('does not list a batch already past its date as expiring soon', async () => {
  const add = (expiryDate: string) => BatchService.addBatch({ workspaceId: 'w', productId: 'p', quantity: 1, cost: 1, expiryDate });
  await add('2020-01-01');
  const today = new Date();
  const soon = await add(new Date(today.getTime() + 5 * 86_400_000).toISOString());
  expect((await BatchService.getExpiringSoon('w')).map((b) => b.id)).toEqual([soon.id]);
});

it('gives the use of an offer back when the whole sale is refunded', async () => {
  const product = {
    id: 'p', workspace_id: 'w', name: 'p', cost_price: 1, sale_price: 10, stock_quantity: 5,
    min_stock_level: 0, is_quick_key: false, age_restricted: false,
  };
  await db.products.add(product);
  await db.promotions.add({ id: 'promo', workspace_id: 'w', times_used: 0, is_active: true } as never);
  const { sale } = await SalesService.completeSale({
    workspaceId: 'w', userId: 'u',
    items: [{ id: 'l', product, quantity: 1, subtotal: 8, discount: 2, appliedPromotionId: 'promo' }],
    payments: [{ method: 'cash', amount: 8 }],
  });
  expect((await db.promotions.get('promo'))?.times_used).toBe(1);

  await ReturnService.refundSale({
    saleId: sale.id, lines: [{ saleItemId: sale.items[0].id, quantity: 1, restock: true }],
    method: 'cash', reason: 'changed_mind', userId: 'u',
  });

  expect((await db.promotions.get('promo'))?.times_used).toBe(0);
});
