import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, type LocalProduct } from '../../database/dexieDb';
import type { CartItem, Product } from '../../types';
import { DrawerService } from '../DrawerService';
import { ReturnService } from '../ReturnService';
import { SalesService } from '../SalesService';

const WS = 'ws-1';

const product = (id: string, over: Partial<LocalProduct> = {}): LocalProduct => ({
  id, workspace_id: WS, name: id, cost_price: 1, sale_price: 60, stock_quantity: 20,
  min_stock_level: 1, is_quick_key: false, age_restricted: false, ...over,
});

const line = (p: Product, over: Partial<CartItem> = {}): CartItem => ({
  id: crypto.randomUUID(), product: p, quantity: 1, subtotal: p.sale_price, ...over,
});

const sell = (items: CartItem[]) => SalesService.completeSale({
  workspaceId: WS, userId: 'u1', items,
  payments: [{ method: 'cash', amount: items.reduce((sum, item) => sum + item.subtotal, 0) }],
});

const refund = (saleId: string, saleItemId: string) => ReturnService.refundSale({
  saleId, lines: [{ saleItemId, quantity: 1, restock: true }], method: 'cash', reason: 'changed_mind', userId: 'u1',
});

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('refunds in the period figures', () => {
  it('does not take a refunded unused gift card out of net sales', async () => {
    const card = product('giftcard-1', { sale_price: 50 });
    await db.products.add(card);
    const { sale } = await sell([line(card, { giftCard: { number: 'GC1', amount: 50 } })]);
    await refund(sale.id, sale.items[0].id);

    const summary = await DrawerService.summarize({ workspaceId: WS, from: '2000-01-01' });

    expect(summary).toMatchObject({ sales: 0, refunds: 0, net: 0 });
    expect(summary.cash).toMatchObject({ sales: 50, refunds: 50, expected: 0 });
  });

  it('gives back the VAT of the refunded line when rates differ', async () => {
    const wine = product('wine', { category_id: 'drinks' });
    const bread = product('bread', { category_id: 'food' });
    await db.products.bulkAdd([wine, bread]);
    const rule = { workspace_id: WS, type: 'vat' as const, is_active: true, is_default: false, priority: 0, applies_to: 'category' as const };
    await db.tax_rules.bulkAdd([
      { ...rule, id: 't20', name: '20', rate: 20, category_id: 'drinks' },
      { ...rule, id: 't9', name: '9', rate: 9, category_id: 'food' },
    ]);

    const { sale } = await sell([line(wine), line(bread)]);
    expect(sale.tax_amount).toBe(14.95);
    const record = await refund(sale.id, sale.items[1].id);
    expect(record.tax_amount).toBe(4.95);
    const rest = await refund(sale.id, sale.items[0].id);
    expect(rest.tax_amount).toBe(10);
  });
});

describe('loyalty points of a sale refunded in parts', () => {
  it('takes back the point when two halves are refunded one after the other', async () => {
    const milk = product('milk', { sale_price: 5 });
    await db.products.add(milk);
    await db.customers.add({ id: 'c1', workspace_id: WS, name: 'Ann', points: 0, total_spent: 0, visit_count: 0 } as never);
    const { sale } = await SalesService.completeSale({
      workspaceId: WS, userId: 'u1', customerId: 'c1', items: [line(milk, { quantity: 2, subtotal: 10 })],
      payments: [{ method: 'cash', amount: 10 }],
    });
    expect((await db.customers.get('c1'))?.points).toBe(1);

    await refund(sale.id, sale.items[0].id);
    await refund(sale.id, sale.items[0].id);

    expect(await db.customers.get('c1')).toMatchObject({ points: 0, total_spent: 0 });
  });
});
