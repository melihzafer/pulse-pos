import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../database/dexieDb';
import { LayawayService } from '../LayawayService';

const WORKSPACE = 'ws-1';

// Shelf prices include VAT: 1 x 120 is 120 in total, 20 of it VAT
const create = (depositAmount: number, productId = 'p1') =>
  LayawayService.createLayawayOrder(WORKSPACE, {
    customerId: 'c1',
    userId: 'u1',
    items: [{ productId, quantity: 1, unitPrice: 120 }],
    depositAmount,
  });

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.products.add({
    id: 'p1',
    workspace_id: WORKSPACE,
    name: 'Milk',
    sale_price: 120,
    cost_price: 50,
    stock_quantity: 5,
  } as Parameters<typeof db.products.add>[0]);
});

const movements = async () => (await db.cash_transactions.toArray()).map(({ type, source, method, amount }) => ({ type, source, method, amount }));
const stock = async () => (await db.products.get('p1'))?.stock_quantity;

describe('LayawayService', () => {
  it('charges the shelf price and takes the VAT out of it', async () => {
    const { order } = await create(24);
    expect(order).toMatchObject({ total: 120, tax: 20, subtotal: 100 });
  });

  it('subtracts the deposit from the balance once', async () => {
    const { order } = await create(24);

    expect(order.balance_due).toBe(96);
    const stored = await db.layaway_orders.get(order.id);
    expect(stored).toMatchObject({ balance_due: 96, status: 'active', user_id: 'u1' });
    expect(await db.layaway_payments.toArray()).toMatchObject([{ amount: 24, payment_method: 'cash' }]);
    expect(await stock()).toBe(4);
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

  it('refuses a deposit below the minimum or above the total', async () => {
    await expect(create(23.99)).rejects.toThrow('at least 20%');
    await expect(create(120.01)).rejects.toThrow('more than the total');
    expect(await db.layaway_orders.count()).toBe(0);
    expect(await db.cash_transactions.count()).toBe(0);
    expect(await stock()).toBe(5);
  });

  it('refuses more goods than there are, also across two lines', async () => {
    await expect(LayawayService.createLayawayOrder(WORKSPACE, {
      customerId: 'c1', userId: 'u1', depositAmount: 720,
      items: [{ productId: 'p1', quantity: 3, unitPrice: 120 }, { productId: 'p1', quantity: 3, unitPrice: 120 }],
    })).rejects.toThrow('Not enough stock');
    expect(await stock()).toBe(5);
  });

  it('never takes more than is due', async () => {
    const { order } = await create(24);
    await expect(LayawayService.recordPayment(order.id, 96.01)).rejects.toThrow('left to pay');
    await expect(LayawayService.recordPayment(order.id, 0)).rejects.toThrow('above zero');
    expect((await db.layaway_orders.get(order.id))?.balance_due).toBe(96);
    expect(await db.layaway_payments.count()).toBe(1);
  });

  it('books every payment into the drawer with its method', async () => {
    const { order } = await create(24);
    await LayawayService.recordPayment(order.id, 50, { method: 'card', userId: 'u1' });
    expect(await movements()).toEqual(expect.arrayContaining([
      { type: 'pay_in', source: 'layaway', method: 'cash', amount: 24 },
      { type: 'pay_in', source: 'layaway', method: 'card', amount: 50 },
    ]));
    expect(await db.cash_transactions.count()).toBe(2);
  });

  it('refuses percentages that are not numbers', async () => {
    await expect(LayawayService.createLayawayOrder(WORKSPACE, {
      customerId: 'c1', userId: 'u1', depositAmount: 24,
      items: [{ productId: 'p1', quantity: 1, unitPrice: 120 }],
      depositPercentage: Number.NaN,
    })).rejects.toThrow('Percentages');

    expect(await db.layaway_orders.count()).toBe(0);
    expect(await db.layaway_payments.count()).toBe(0);
    expect(await stock()).toBe(5);
  });

  it('numbers orders without gaps, also after a failed one', async () => {
    const first = await create(24);
    await expect(create(1)).rejects.toThrow();
    const second = await create(24);
    expect([first.order.order_number, second.order.order_number]).toEqual(['LAY-001', 'LAY-002']);
  });

  it('refunds what was paid less the fee and puts the goods back', async () => {
    const { order } = await create(24);
    await LayawayService.recordPayment(order.id, 26);

    const result = await LayawayService.cancelLayaway(order.id);

    expect(result).toEqual({ paid: 50, fee: 5, refundAmount: 45 });
    expect((await db.layaway_orders.get(order.id))?.status).toBe('cancelled');
    expect(await stock()).toBe(5);
    expect(await movements()).toEqual(expect.arrayContaining([{ type: 'refund', source: 'layaway', method: 'cash', amount: 45 }]));
    expect((await LayawayService.getLayawayOrderById(order.id))?.refunds).toHaveLength(1);
  });

  it('can waive the fee and refuses to cancel twice', async () => {
    const { order } = await create(24);
    expect(await LayawayService.cancelLayaway(order.id, { applyRestockingFee: false, refundMethod: 'card' }))
      .toMatchObject({ refundAmount: 24, fee: 0 });
    await expect(LayawayService.cancelLayaway(order.id)).rejects.toThrow('not active');
    expect(await stock()).toBe(5);
    expect(await db.cash_transactions.count()).toBe(2);
  });

  it('records nothing twice when a completed order is completed again', async () => {
    const { order } = await create(120);
    await expect(LayawayService.completeLayaway(order.id)).rejects.toThrow('not active');
    await expect(LayawayService.recordPayment(order.id, 1)).rejects.toThrow('not active');
    expect(await db.cash_transactions.count()).toBe(1);
    expect(await db.sales.count()).toBe(0);
  });
});
