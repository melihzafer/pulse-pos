import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, LocalCommissionEarned, LocalGiftCard, LocalProduct } from '../../database/dexieDb';
import type { CartItem, Product } from '../../types';
import { CommissionService } from '../CommissionService';
import { ReturnService } from '../ReturnService';
import { SalesService } from '../SalesService';

const WS = 'ws-1';

const product = (id: string, over: Partial<LocalProduct> = {}): LocalProduct => ({
  id, workspace_id: WS, name: `Product ${id}`, cost_price: 1, sale_price: 2, stock_quantity: 20,
  min_stock_level: 5, is_quick_key: false, age_restricted: false, ...over,
});

const line = (p: Product, quantity: number, over: Partial<CartItem> = {}): CartItem => ({
  id: crypto.randomUUID(), product: p, quantity, subtotal: quantity * p.sale_price, ...over,
});

const earnedRow = (over: Partial<LocalCommissionEarned> & Pick<LocalCommissionEarned, 'id' | 'amount'>): LocalCommissionEarned => ({
  workspace_id: WS,
  user_id: 'user-1',
  sale_id: 'sale-1',
  rate_type: 'percentage',
  rate_value: 10,
  status: 'pending',
  created_at: '2024-01-15T12:00:00.000Z',
  ...over,
});

const giftCard = (over: Partial<LocalGiftCard> & Pick<LocalGiftCard, 'id' | 'card_number'>): LocalGiftCard => ({
  workspace_id: WS,
  balance: 10,
  original_amount: 10,
  is_active: true,
  issued_date: '2024-01-01T00:00:00.000Z',
  ...over,
});

const sell = (items: CartItem[], over: Partial<Parameters<typeof SalesService.completeSale>[0]> = {}) =>
  SalesService.completeSale({
    workspaceId: WS, userId: 'u1', items,
    payments: [{ method: 'cash', amount: items.reduce((sum, item) => sum + item.subtotal, 0) }],
    ...over,
  });

const january = {
  workspaceId: WS,
  userId: 'user-1',
  periodStart: '2024-01-01T00:00:00.000Z',
  periodEnd: '2024-01-31T23:59:59.999Z',
};

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('commission of a stored sale', () => {
  it('books a rate that is bound to a category', async () => {
    const cola = product('p1', { category_id: 'drinks', sale_price: 10, stock_quantity: 5 });
    await db.products.add(cola);
    // The account percentage must not be used while a detailed rate exists
    await db.users.add({ id: 'u1', workspace_id: WS, username: 'eli', password_hash: '', full_name: 'Eli', role_id: 'r', is_active: true, commission_rate: 50 });
    await db.commission_rates.add({ id: 'r1', workspace_id: WS, user_id: 'u1', type: 'percentage', rate: 10, category_id: 'drinks', is_active: true });

    await sell([line(cola, 1)]);

    const rows = await db.commission_earned.toArray();
    expect(rows.map(row => row.amount)).toEqual([1]);
    expect(rows[0]).toMatchObject({ rate_type: 'percentage', rate_value: 10, status: 'pending', user_id: 'u1' });
  });

  it('books a category rate on the price after the discount', async () => {
    const cola = product('p1', { category_id: 'drinks', sale_price: 10, stock_quantity: 5 });
    await db.products.add(cola);
    await db.commission_rates.add({ id: 'r1', workspace_id: WS, user_id: 'u1', type: 'percentage', rate: 10, category_id: 'drinks', is_active: true });

    await sell([line(cola, 2, { discount: 4, subtotal: 16 })]);

    expect((await db.commission_earned.toArray()).map(row => row.amount)).toEqual([1.6]);
  });

  it('books nothing for a category the rate does not cover', async () => {
    const bread = product('p2', { category_id: 'bakery', sale_price: 10, stock_quantity: 5 });
    await db.products.add(bread);
    await db.commission_rates.add({ id: 'r1', workspace_id: WS, user_id: 'u1', type: 'percentage', rate: 10, category_id: 'drinks', is_active: true });

    await sell([line(bread, 1)]);

    expect(await db.commission_earned.count()).toBe(0);
  });
});

describe('commission payouts', () => {
  it('pays only what was earned inside the period', async () => {
    await db.commission_earned.bulkAdd([
      earnedRow({ id: 'e1', amount: 20, created_at: '2024-01-15T12:00:00.000Z' }),
      earnedRow({ id: 'e2', amount: 15, created_at: '2024-02-10T12:00:00.000Z' }),
    ]);

    const payout = await CommissionService.processPayout(january);

    expect(payout.amount).toBe(20);
    expect(payout).toMatchObject({ period_start: january.periodStart, period_end: january.periodEnd, status: 'paid' });
    expect((await db.commission_earned.get('e1'))?.status).toBe('paid');
    expect((await db.commission_earned.get('e2'))?.status).toBe('pending');

    await expect(CommissionService.processPayout(january)).rejects.toThrow('NO_PENDING_COMMISSIONS');
    expect(await db.commission_payouts.count()).toBe(1);
    expect((await db.commission_earned.get('e2'))?.status).toBe('pending');
  });

  it('reads a date-only period as the whole day', async () => {
    await db.commission_earned.bulkAdd([
      // The shop's own clock decides which day it was
      earnedRow({ id: 'e1', amount: 20, created_at: new Date('2024-01-31T23:59:00').toISOString() }),
      earnedRow({ id: 'e2', amount: 15, created_at: new Date('2024-02-01T00:00:00').toISOString() }),
    ]);

    const payout = await CommissionService.processPayout({ workspaceId: WS, userId: 'user-1', periodStart: '2024-01-01', periodEnd: '2024-01-31' });

    expect(payout.amount).toBe(20);
    expect((await db.commission_earned.get('e1'))?.status).toBe('paid');
    expect((await db.commission_earned.get('e2'))?.status).toBe('pending');
  });

  it('adds the payout up without float residue', async () => {
    await db.commission_earned.bulkAdd([earnedRow({ id: 'e1', amount: 0.1 }), earnedRow({ id: 'e2', amount: 0.2 })]);

    const payout = await CommissionService.processPayout(january);

    expect(payout.amount).toBe(0.3);
  });

  it('marks nothing paid when the payout record cannot be stored', async () => {
    await db.commission_earned.bulkAdd([earnedRow({ id: 'e1', amount: 20 }), earnedRow({ id: 'e2', amount: 15 })]);
    const hook = () => { throw new Error('disk full'); };
    db.commission_payouts.hook('creating', hook);

    await expect(CommissionService.processPayout(january)).rejects.toThrow('disk full');

    db.commission_payouts.hook('creating').unsubscribe(hook);
    expect((await db.commission_earned.get('e1'))?.status).toBe('pending');
    expect((await db.commission_earned.get('e2'))?.status).toBe('pending');
    expect(await db.commission_payouts.count()).toBe(0);
  });

  it('pays a commission once when two payouts run at the same time', async () => {
    await db.commission_earned.bulkAdd([earnedRow({ id: 'e1', amount: 20 }), earnedRow({ id: 'e2', amount: 15 })]);

    const results = await Promise.allSettled([CommissionService.processPayout(january), CommissionService.processPayout(january)]);

    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await db.commission_payouts.count()).toBe(1);
    expect((await db.commission_payouts.toArray()).map(payout => payout.amount)).toEqual([35]);
  });
});

describe('commission summary', () => {
  it('adds up without float residue and leaves cancelled rows out', async () => {
    await db.commission_earned.bulkAdd([
      earnedRow({ id: 'a', amount: 0.1, status: 'pending', created_at: '2024-01-10T10:00:00.000Z' }),
      earnedRow({ id: 'b', amount: 0.2, status: 'pending', created_at: '2024-01-11T10:00:00.000Z' }),
      earnedRow({ id: 'c', amount: 5, status: 'cancelled', created_at: '2024-01-12T10:00:00.000Z' }),
    ]);

    const summary = await CommissionService.getSummary('user-1', WS, '2024-01-01T00:00:00.000Z', '2024-01-31T23:59:59.999Z');

    expect(summary).toEqual({ totalEarned: 0.3, pending: 0.3, approved: 0, paid: 0, transactionCount: 2 });
  });

  it('counts approved and paid rows in the total', async () => {
    await db.commission_earned.bulkAdd([
      earnedRow({ id: 'a', amount: 1.1, status: 'approved', created_at: '2024-01-10T10:00:00.000Z' }),
      earnedRow({ id: 'b', amount: 2.2, status: 'paid', created_at: '2024-01-11T10:00:00.000Z' }),
      earnedRow({ id: 'c', amount: 0.1, status: 'pending', created_at: '2024-01-12T10:00:00.000Z' }),
    ]);

    const summary = await CommissionService.getSummary('user-1', WS, '2024-01-01T00:00:00.000Z', '2024-01-31T23:59:59.999Z');

    expect(summary).toEqual({ totalEarned: 3.4, pending: 0.1, approved: 1.1, paid: 2.2, transactionCount: 3 });
  });
});

describe('refund lines', () => {
  it('refuses lines that together refund more of an item than is left', async () => {
    const milk = product('milk', { sale_price: 2, stock_quantity: 20 });
    await db.products.add(milk);
    const { sale } = await sell([line(milk, 5)]);
    const [item] = sale.items;

    await expect(ReturnService.refundSale({
      saleId: sale.id,
      lines: [
        { saleItemId: item.id, quantity: 3, restock: true },
        { saleItemId: item.id, quantity: 3, restock: true },
      ],
      method: 'cash', reason: 'changed_mind', userId: 'u1',
    })).rejects.toThrow('TOO_MANY');

    expect(await db.returns.count()).toBe(0);
    expect(await db.return_items.count()).toBe(0);
    expect((await db.products.get('milk'))?.stock_quantity).toBe(15);
    expect((await db.sales.get(sale.id))?.refunded_amount).toBeUndefined();
  });

  it('allows two lines for one item when together they stay within what is left', async () => {
    const milk = product('milk', { sale_price: 2, stock_quantity: 20 });
    await db.products.add(milk);
    const { sale } = await sell([line(milk, 5)]);
    const [item] = sale.items;

    const record = await ReturnService.refundSale({
      saleId: sale.id,
      lines: [
        { saleItemId: item.id, quantity: 3, restock: true },
        { saleItemId: item.id, quantity: 2, restock: true },
      ],
      method: 'cash', reason: 'changed_mind', userId: 'u1',
    });

    expect(record).toMatchObject({ total_refund: 10, tax_amount: 1.67, status: 'completed' });
    expect((await db.return_items.toArray()).map(row => row.quantity_returned).sort()).toEqual([2, 3]);
    expect((await db.products.get('milk'))?.stock_quantity).toBe(20);
    expect(await db.sales.get(sale.id)).toMatchObject({ status: 'refunded', refunded_amount: 10 });
  });
});

describe('gift card numbers at checkout', () => {
  it('spends a card typed with spaces and lower case', async () => {
    const cola = product('cola', { sale_price: 10, stock_quantity: 5 });
    await db.products.add(cola);
    await db.gift_cards.add(giftCard({ id: 'card-1', card_number: 'GCABC123' }));

    await sell([line(cola, 1)], { payments: [{ method: 'gift_card', amount: 10, reference: ' gcabc123 ' }] });

    expect((await db.gift_cards.get('card-1'))?.balance).toBe(0);
  });

  it('stores a sold card under its printed number', async () => {
    const card = product('giftcard-1', { sale_price: 5, stock_quantity: 0 });
    await db.products.add(card);

    const { sale } = await sell([line(card, 1, { giftCard: { number: ' gcnew1 ', amount: 5 } })]);

    expect((await db.gift_cards.toArray()).map(row => row.card_number)).toEqual(['GCNEW1']);
    expect(sale.items[0].gift_card_number).toBe('GCNEW1');
  });

  it('refuses a card number that already exists in another spelling', async () => {
    const card = product('giftcard-1', { sale_price: 5, stock_quantity: 0 });
    await db.products.add(card);
    await db.gift_cards.add(giftCard({ id: 'card-1', card_number: 'GCNEW1', balance: 5, original_amount: 5 }));

    await expect(sell([line(card, 1, { giftCard: { number: ' gcnew1 ', amount: 5 } })])).rejects.toThrow('GIFT_CARD_EXISTS');

    expect(await db.gift_cards.count()).toBe(1);
    expect(await db.sales.count()).toBe(0);
  });
});

describe('gift card numbers on refunds', () => {
  /** A sale stored before numbers were normalised, with the number as it was typed */
  const legacySale = async (item: { gift_card_number?: string }) => {
    const milk = product('milk', { sale_price: 10, stock_quantity: 20 });
    await db.products.add(milk);
    await db.sales.add({
      id: 'sale-legacy', workspace_id: WS, total_amount: 10, payment_method: 'split',
      payments: [{ method: 'gift_card', amount: 10, reference: ' gcabc123 ' }],
      status: 'completed', created_at: '2024-01-01T10:00:00.000Z',
    });
    await db.sale_items.add({
      id: 'item-1', sale_id: 'sale-legacy', product_id: 'milk', product_name_snapshot: 'Product milk',
      cost_snapshot: 1, price_snapshot: 10, quantity: 1, ...item,
    });
  };

  it('finds the card that paid, whatever the spelling of the reference', async () => {
    await legacySale({});
    await db.gift_cards.add(giftCard({ id: 'card-1', card_number: 'GCABC123', balance: 0, original_amount: 10 }));

    const record = await ReturnService.refundSale({
      saleId: 'sale-legacy', lines: [{ saleItemId: 'item-1', quantity: 1, restock: true }],
      method: 'gift_card', reason: 'changed_mind', userId: 'u1',
    });

    expect(record.total_refund).toBe(10);
    expect((await db.gift_cards.get('card-1'))?.balance).toBe(10);
  });

  it('cancels a sold card stored under an unnormalised number', async () => {
    await legacySale({ gift_card_number: ' gcabc123 ' });
    await db.gift_cards.add(giftCard({ id: 'card-1', card_number: 'GCABC123' }));

    await ReturnService.refundSale({
      saleId: 'sale-legacy', lines: [{ saleItemId: 'item-1', quantity: 1, restock: true }],
      method: 'cash', reason: 'changed_mind', userId: 'u1',
    });

    expect(await db.gift_cards.get('card-1')).toMatchObject({ balance: 0, is_active: false });
  });
});
