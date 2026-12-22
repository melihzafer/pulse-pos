import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../database/dexieDb';
import { LayawayService } from '../LayawayService';

const WORKSPACE = 'ws-1';

// 1 x 100 + 20% VAT = 120 total
const create = (depositAmount: number, productId = 'p1') =>
  LayawayService.createLayawayOrder(WORKSPACE, {
    customerId: 'c1',
    userId: 'u1',
    items: [{ productId, quantity: 1, unitPrice: 100 }],
    depositAmount,
    depositPercentage: 20,
  });

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.products.add({
    id: 'p1',
    workspace_id: WORKSPACE,
    name: 'Milk',
    sale_price: 100,
    cost_price: 50,
    stock_quantity: 5,
  } as Parameters<typeof db.products.add>[0]);
});

describe('LayawayService', () => {
  it('subtracts the deposit from the balance once', async () => {
    const { order } = await create(24);

    expect(order.balance_due).toBe(96);
    const stored = await db.layaway_orders.get(order.id);
    expect(stored).toMatchObject({ balance_due: 96, status: 'active', user_id: 'u1' });
    expect(await db.layaway_payments.toArray()).toMatchObject([{ amount: 24 }]);
    expect((await db.products.get('p1'))?.stock_quantity).toBe(4);
  });

  it('keeps an order with a 50% deposit active until the rest is paid', async () => {
    const { order } = await create(60);
    expect((await db.layaway_orders.get(order.id))?.status).toBe('active');

    await LayawayService.recordPayment(order.id, 60);
    expect(await db.layaway_orders.get(order.id)).toMatchObject({ balance_due: 0, status: 'completed' });
  });

  it('completes an order that is paid in full up front', async () => {
    const { order } = await create(120);
    expect(order).toMatchObject({ balance_due: 0, status: 'completed' });
  });

  it('leaves no float residue after paying in thirds', async () => {
    const { order } = await create(40.1);
    await LayawayService.recordPayment(order.id, 39.8);
    await LayawayService.recordPayment(order.id, 40.1);
    expect(await db.layaway_orders.get(order.id)).toMatchObject({ balance_due: 0, status: 'completed' });
  });

  it('stores the deposit in whole cents', async () => {
    const { order } = await create(24.136);
    expect(order).toMatchObject({ deposit_amount: 24.14, balance_due: 95.86 });
    expect(await db.layaway_payments.toArray()).toMatchObject([{ amount: 24.14 }]);
  });

  it('saves nothing when a product is missing', async () => {
    await expect(create(24, 'missing')).rejects.toThrow('not found');
    expect(await db.layaway_orders.count()).toBe(0);
    expect(await db.layaway_payments.count()).toBe(0);
  });
});
