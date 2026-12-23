import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { db } from '../../database/dexieDb';
import { DrawerService } from '../DrawerService';
import { LayawayService } from '../LayawayService';

const WS = 'ws-1';

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.products.add({
    id: 'p', workspace_id: WS, name: 'p', cost_price: 50, sale_price: 120, stock_quantity: 5,
    min_stock_level: 0, is_quick_key: false, age_restricted: false,
  });
});

const create = () => LayawayService.createLayawayOrder(WS, {
  customerId: 'c', userId: 'u', items: [{ productId: 'p', quantity: 1, unitPrice: 120 }], depositAmount: 30,
});
const today = () => DrawerService.summarize({ workspaceId: WS, from: '2000-01-01' });

it('owes VAT as money arrives and records the sale at handover without counting money again', async () => {
  const { order } = await create();
  expect(await today()).toMatchObject({ salesCount: 0, tax: 0, layawayTax: 5, taxDue: 5 });

  await LayawayService.recordPayment(order.id, 90);

  const summary = await today();
  expect(summary).toMatchObject({ salesCount: 1, sales: 120, tax: 20, layawayTax: 20, layawayTaxSettled: 20, taxDue: 20 });
  expect(summary.cash).toMatchObject({ sales: 0, collected: 120, expected: 120 });
  expect((await db.products.get('p'))?.stock_quantity).toBe(4);
});

it('takes the VAT of a cancelled order back, the kept fee included', async () => {
  const { order } = await create();
  await LayawayService.cancelLayaway(order.id);
  expect(await today()).toMatchObject({ layawayTax: 0, taxDue: 0, salesCount: 0 });
});
