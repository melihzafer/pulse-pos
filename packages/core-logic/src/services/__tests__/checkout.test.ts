import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The settings store saves itself; Node has no localStorage. Hoisted, so it runs before the imports.
vi.hoisted(() => {
  const values = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
});

import { db, LocalProduct } from '../../database/dexieDb';
import { useCartStore } from '../../store/cartStore';
import { useSettingsStore } from '../../store/settingsStore';
import type { Promotion, SalePayment } from '../../types';
import { includedTax, roundMoney, sumMoney } from '../../utils/money';
import { DrawerService } from '../DrawerService';
import { MarketService } from '../MarketService';
import { isPromotionRunning } from '../pricing';
import { ReturnService } from '../ReturnService';
import { SalesService } from '../SalesService';

const WS = 'default-workspace';
const product = (id: string, sale_price: number, over: Partial<LocalProduct> = {}): LocalProduct => ({
  id, workspace_id: WS, name: id, cost_price: 1, sale_price, stock_quantity: 20, min_stock_level: 5,
  is_quick_key: false, age_restricted: false, ...over,
});
const milk = product('milk', 2.3);
const bread = product('bread', 1.2);
const beer = product('beer', 2.2);
const promo = (over: Partial<Promotion>): Promotion => ({
  id: crypto.randomUUID(), workspace_id: WS, name: 'p', type: 'discount_percent', rules: {}, is_active: true, priority: 1, times_used: 0, ...over,
});
const cart = () => useCartStore.getState();
const pay = (payments: SalePayment[], over: Partial<Parameters<typeof SalesService.completeSale>[0]> = {}) =>
  SalesService.completeSale({ workspaceId: WS, items: cart().items, payments, userId: 'u1', customerId: cart().customer?.id, ...over });
const customer = { id: 'c1', workspace_id: WS, name: 'Ann', points: 0, tier: 'bronze' as const, total_spent: 0, visit_count: 0, tags: [], credit_balance: 0 };
const start = () => new Date(Date.now() - 1000).toISOString();

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.products.bulkAdd([milk, bread, beer]);
  cart().clearCart();
  useSettingsStore.setState({ allowOversell: false });
  await cart().setItems([]);
});

describe('money', () => {
  it('rounds to cents without float residue', () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(-1.005)).toBe(-1.01);
    expect(Object.is(roundMoney(-0.001), 0)).toBe(true);
    expect(sumMoney([0.1, 0.2])).toBe(0.3);
    expect(includedTax(12, 20)).toBe(2);
  });
});

describe('cart', () => {
  it('keeps every one of many quick taps', async () => {
    await Promise.all([cart().addToCart(milk), cart().addToCart(milk), cart().addToCart(bread), cart().addToCart(milk)]);
    expect(cart().items.map((i) => [i.product.id, i.quantity])).toEqual([['milk', 3], ['bread', 1]]);
    expect(cart().getTotal()).toBe(8.1);
  });

  it('stops at the stock level, unless overselling is allowed', async () => {
    await db.products.update('milk', { stock_quantity: 2 });
    expect(await cart().addToCart(milk, 5)).toEqual({ added: true, available: 2 });
    expect(await cart().addToCart(milk)).toEqual({ added: false, available: 2 });
    expect(await cart().updateQuantity(cart().items[0].id, 9)).toBe(2);
    useSettingsStore.setState({ allowOversell: true });
    expect(await cart().updateQuantity(cart().items[0].id, 9)).toBe(9);
  });

  it('parks the customer too and never drops the cart in progress', async () => {
    await db.customers.add(customer);
    await cart().addToCart(milk);
    cart().setCustomer(customer);
    expect(await cart().parkOrder('table 4')).toBe(true);
    expect([cart().items.length, cart().customer]).toEqual([0, null]);
    await cart().addToCart(bread);
    await cart().restoreOrder((await db.parked_sales.toArray())[0]);
    expect(cart().items[0].product.id).toBe('milk');
    expect(cart().customer?.id).toBe('c1');
    expect((await db.parked_sales.toArray()).map((p) => p.items[0].product.id)).toEqual(['bread']);
  });

  it('restores a parked sale only as far as the stock still goes', async () => {
    await cart().addToCart(milk, 5);
    await cart().addToCart(bread, 2);
    await cart().parkOrder();
    await db.products.update('milk', { stock_quantity: 3 });
    await db.products.update('bread', { stock_quantity: 0 });
    expect(await cart().restoreOrder((await db.parked_sales.toArray())[0])).toEqual(['milk', 'bread']);
    expect(cart().items.map((i) => [i.product.id, i.quantity])).toEqual([['milk', 3]]);
  });

  it('sells a variant with its own price and stock', async () => {
    const variant = {
      id: 'v1', workspace_id: WS, product_id: 'milk', name: 'Large', attributes: {}, cost_price: 2, sale_price: 4, stock_quantity: 3, min_stock_level: 1, is_active: true, barcode: '999',
    };
    await db.product_variants.add(variant);
    const found = await new MarketService().findProduct('999');
    await cart().addToCart(found!.product, 1, { variant: found!.variant });
    await cart().addToCart(milk);
    const { sale } = await pay([{ method: 'card', amount: 6.3 }]);
    expect(sale.items.map((i) => i.product_name_snapshot)).toEqual(['milk (Large)', 'milk']);
    expect((await db.product_variants.get('v1'))?.stock_quantity).toBe(2);
    expect((await db.products.get('milk'))?.stock_quantity).toBe(19);
  });

  it('finds a scale barcode by sku without failing', async () => {
    await expect(new MarketService().findProduct('2012345006789')).resolves.toBeNull();
  });
});

describe('promotions', () => {
  const totals = async (...promos: Promotion[]) => {
    await db.promotions.bulkAdd(promos);
    await cart().setItems(cart().items);
    return cart().items.map((i) => i.subtotal);
  };

  it('gives a line one promotion only, so the total cannot go below zero', async () => {
    await cart().addToCart(milk, 2);
    const result = await totals(
      promo({ type: 'fixed_amount', rules: { fixed_amount: 2 }, target_variants: ['milk'], priority: 5 }),
      promo({ type: 'bogo', rules: { product_id: 'milk', buy_qty: 1, get_qty: 1, discount_percent: 100 }, target_variants: ['milk'] }),
    );
    expect(result).toEqual([0.6]);
  });

  it('takes the discount back when the cart no longer qualifies', async () => {
    await cart().addToCart(milk, 3);
    expect(await totals(promo({ type: 'bundle', rules: { min_items: 3, discount_percent: 50 } }))).toEqual([3.45]);
    await cart().updateQuantity(cart().items[0].id, 2);
    expect(cart().items[0]).toMatchObject({ subtotal: 4.6, discount: 0, appliedPromotionId: undefined });
  });

  it('gives the free product only when the other one is bought', async () => {
    const deal = promo({ type: 'bogo', rules: { product_id: 'bread', buy_qty: 2, get_qty: 1, discount_percent: 100 }, target_variants: ['milk'] });
    await cart().addToCart(bread, 2);
    expect(await totals(deal)).toEqual([2.4]);
    await cart().addToCart(milk, 2);
    // The free bread's 1.20 is shared with the two milks that earned it
    expect(cart().items.map((i) => i.subtotal)).toEqual([2.15, 3.65]);
  });

  it('shares a deal only with the paid units its free ones were earned by', async () => {
    const deal = promo({ type: 'bogo', rules: { product_id: 'bread', buy_qty: 1, get_qty: 1, discount_percent: 100 }, target_variants: ['milk'] });
    await cart().addToCart(bread, 1);
    await cart().addToCart(milk, 5);
    // One free bread (1.20) over one bread and one milk (2.30), not over all five
    expect(await totals(deal)).toEqual([0.79, 10.71]);
  });

  it('treats 0 percent as no discount and caps silly values', async () => {
    await cart().addToCart(milk, 2);
    expect(await totals(promo({ type: 'bogo', rules: { product_id: 'milk', discount_percent: 0 }, target_variants: ['milk'] }))).toEqual([4.6]);
    expect(await totals(promo({ rules: { discount_percent: 500 } }))).toEqual([0]);
  });

  it('runs past midnight', () => {
    const night = promo({ conditions: { time_range: { start: '22:00', end: '02:00' }, days_of_week: [5] } });
    expect(isPromotionRunning(night, new Date(2026, 11, 25, 23, 0))).toBe(true); // Friday
    expect(isPromotionRunning(night, new Date(2026, 11, 26, 1, 0))).toBe(true); // Saturday, still Friday night
    expect(isPromotionRunning(night, new Date(2026, 11, 25, 1, 0))).toBe(false);
    expect(isPromotionRunning(night, new Date(2026, 11, 25, 12, 0))).toBe(false);
  });

  it('runs an older date-only promotion through its last day', () => {
    const last = promo({ start_date: '2026-12-01', end_date: '2026-12-25' });
    expect(isPromotionRunning(last, new Date(2026, 11, 25, 21, 0))).toBe(true);
    expect(isPromotionRunning(last, new Date(2026, 11, 26, 0, 1))).toBe(false);
    expect(isPromotionRunning(last, new Date(2026, 10, 30, 23, 59))).toBe(false);
  });

  it('counts uses and stops at the limit', async () => {
    await cart().addToCart(milk);
    await totals(promo({ id: 'p1', rules: { discount_percent: 10 }, max_uses: 1 }));
    await pay([{ method: 'cash', amount: 2.07 }]);
    expect((await db.promotions.get('p1'))?.times_used).toBe(1);
    await cart().setItems(cart().items);
    expect(cart().getTotal()).toBe(2.3);
  });
});

describe('checkout', () => {
  it('stores number, tax, change and location', async () => {
    await cart().addToCart(bread);
    await cart().addToCart(beer);
    const { sale } = await pay([{ method: 'cash', amount: 3.4 }], { cashTendered: 5 });
    expect(sale).toMatchObject({ receipt_number: '000001', tax_amount: 0.57, tax_rate: 20, change_given: 1.6, payment_method: 'cash', total_amount: 3.4 });
    expect(sale.location_id).toBe((await db.locations.toArray())[0].id);
  });

  it('refuses payments that do not match the total', async () => {
    await cart().addToCart(milk);
    await expect(pay([{ method: 'cash', amount: 2 }])).rejects.toThrow('PAYMENT_MISMATCH');
    expect(await db.sales.count()).toBe(0);
  });

  it('creates a gift card only when it is paid, without a discount', async () => {
    await db.promotions.add(promo({ rules: { discount_percent: 10 } }));
    await cart().addGiftCard('GC1', 100, 'Gift card');
    expect(await db.gift_cards.count()).toBe(0);
    expect(cart().getTotal()).toBe(100);
    const { sale } = await pay([{ method: 'card', amount: 100 }]);
    expect(sale.tax_amount).toBe(0);
    expect(await db.gift_cards.toArray()).toMatchObject([{ card_number: 'GC1', balance: 100, is_active: true }]);
  });

  it('spends a gift card with the sale and leaves it alone when the sale fails', async () => {
    await cart().addGiftCard('GC1', 5, 'Gift card');
    await pay([{ method: 'cash', amount: 5 }]);
    await cart().setItems([]);
    await cart().addToCart(milk, 3); // 6.90
    await expect(pay([{ method: 'gift_card', amount: 6.9, reference: 'GC1' }])).rejects.toThrow('GIFT_CARD_TOO_LOW');
    expect((await db.gift_cards.toArray())[0].balance).toBe(5);
    const { sale } = await pay([{ method: 'gift_card', amount: 5, reference: 'GC1' }, { method: 'cash', amount: 1.9 }]);
    expect(sale.payment_method).toBe('split');
    expect((await db.gift_cards.toArray())[0].balance).toBe(0);
  });

  it('takes a gift from the stock once, and hands it out once', async () => {
    await cart().addToCart(milk, 1, { isPayItForward: true });
    await pay([{ method: 'cash', amount: 2.3 }]);
    const [gift] = await db.pay_it_forward.toArray();
    await cart().setItems([]);
    await cart().addToCart(milk, 1, { redeemedFromPifId: gift.id, priceOverride: 0 });
    await pay([]);
    expect((await db.products.get('milk'))?.stock_quantity).toBe(19);
    await expect(pay([])).rejects.toThrow('GIFT_ALREADY_GIVEN');
    expect(await db.sales.count()).toBe(2);
  });

  it('puts a sale on the customer account up to the limit', async () => {
    await db.customers.add(customer);
    await db.customer_debt_accounts.add({ id: 'a1', workspace_id: WS, customer_id: 'c1', credit_limit: 5, current_balance: 0, is_active: true, status: 'active' });
    cart().setCustomer(customer);
    await cart().addToCart(milk, 2);
    await pay([{ method: 'on_account', amount: 4.6 }]);
    expect((await db.customer_debt_accounts.get('a1'))?.current_balance).toBe(4.6);
    await expect(pay([{ method: 'on_account', amount: 4.6 }])).rejects.toThrow('CREDIT_LIMIT_EXCEEDED');
  });

  it('sells the batch that expires first and books commission after discounts', async () => {
    await db.users.add({ id: 'u1', workspace_id: WS, username: 'eli', password_hash: '', full_name: 'Eli', role_id: 'r', is_active: true, commission_rate: 10 });
    await db.product_batches.bulkAdd([
      { id: 'late', workspace_id: WS, product_id: 'milk', quantity: 5, cost: 1, expiry_date: '2030-01-01', received_at: '2026-01-01', is_expired: false, is_depleted: false },
      { id: 'soon', workspace_id: WS, product_id: 'milk', quantity: 1, cost: 1, expiry_date: '2029-01-01', received_at: '2026-02-01', is_expired: false, is_depleted: false },
    ]);
    await db.promotions.add(promo({ rules: { discount_percent: 50 } }));
    await cart().addToCart(milk, 2);
    await pay([{ method: 'cash', amount: 2.3 }]);
    expect((await db.product_batches.toArray()).map((b) => [b.id, b.quantity])).toEqual([['late', 4], ['soon', 0]]);
    expect((await db.commission_earned.toArray()).map((e) => e.amount)).toEqual([0.23]);
  });
});

describe('drawer', () => {
  it('expects only real cash', async () => {
    const shift = await DrawerService.openShift({ workspaceId: WS, startCash: 50, userId: 'u1' });
    await expect(DrawerService.openShift({ workspaceId: WS, startCash: 1 })).rejects.toThrow('SHIFT_ALREADY_OPEN');
    await cart().addGiftCard('GC1', 10, 'Gift card');
    await pay([{ method: 'cash', amount: 10 }]);
    await cart().setItems([]);
    await cart().addToCart(milk, 4); // 9.20
    await pay([{ method: 'gift_card', amount: 4, reference: 'GC1' }, { method: 'card', amount: 3 }, { method: 'cash', amount: 2.2 }]);
    await DrawerService.recordMovement({ workspaceId: WS, type: 'pay_in', source: 'layaway', amount: 20 });
    await DrawerService.recordMovement({ workspaceId: WS, type: 'pay_in', source: 'debt', amount: 7, method: 'card' });
    await DrawerService.recordMovement({ workspaceId: WS, type: 'pay_out', amount: 5, reason: 'Cleaning' });
    await expect(DrawerService.recordMovement({ workspaceId: WS, type: 'pay_out', amount: 500 })).rejects.toThrow('NOT_ENOUGH_CASH');

    const { summary, difference } = await DrawerService.closeShift(shift.id, { countedCash: 77, userId: 'u1' });
    expect(summary).toMatchObject({
      salesCount: 2, sales: 9.2, giftCardsSold: 10, layawayPayments: 20, debtPayments: 7, byMethod: { cash: 12.2, card: 3, gift_card: 4 },
      cash: { opening: 50, sales: 12.2, collected: 20, payIn: 0, payOut: 5, refunds: 0, expected: 77.2 },
    });
    expect(difference).toBe(-0.2);
    expect(await DrawerService.getOpenShift(WS)).toBeUndefined();
  });
});

describe('refunds', () => {
  it('gives back what was paid, in parts, and never more', async () => {
    await db.customers.add(customer);
    cart().setCustomer(customer);
    await db.promotions.add(promo({ type: 'fixed_amount', rules: { fixed_amount: 0.1 } }));
    await cart().addToCart(milk, 3); // 6.60
    const from = start();
    const { sale } = await pay([{ method: 'cash', amount: 6.6 }]);
    const [line] = sale.items;
    const refund = (quantity: number, over = {}) => ReturnService.refundSale({
      saleId: sale.id, lines: [{ saleItemId: line.id, quantity, restock: true }], method: 'cash', reason: 'changed_mind', userId: 'u1', ...over,
    });

    expect(await refund(1)).toMatchObject({ total_refund: 2.2, tax_amount: 0.37, return_number: 'R-000001', status: 'completed' });
    expect(await refund(1, { method: 'store_credit' })).toMatchObject({ total_refund: 2.2 });
    await expect(refund(2)).rejects.toThrow('TOO_MANY');
    await refund(1, { lines: [{ saleItemId: line.id, quantity: 1, restock: false }] });
    await expect(refund(1)).rejects.toThrow('TOO_MANY');

    expect(await db.sales.get(sale.id)).toMatchObject({ status: 'refunded', refunded_amount: 6.6 });
    expect((await db.products.get('milk'))?.stock_quantity).toBe(19); // one was damaged
    expect((await db.customers.get('c1'))?.credit_balance).toBe(2.2);
    const summary = await DrawerService.summarize({ workspaceId: WS, from });
    expect(summary).toMatchObject({ sales: 6.6, refunds: 6.6, net: 0, tax: 0, cash: { sales: 6.6, refunds: 4.4, expected: 2.2 } });
  });

  it('refunds weighed goods to the gram and a gift card only up to what it paid', async () => {
    await cart().addGiftCard('GC1', 2, 'Gift card');
    await pay([{ method: 'cash', amount: 2 }]);
    await cart().setItems([]);
    await cart().addToCart(milk, 1.234); // 2.84
    const { sale } = await pay([{ method: 'gift_card', amount: 2, reference: 'GC1' }, { method: 'cash', amount: 0.84 }]);
    const refund = (quantity: number, method: 'gift_card' | 'cash') => ReturnService.refundSale({
      saleId: sale.id, lines: [{ saleItemId: sale.items[0].id, quantity, restock: true }], method, reason: 'changed_mind', userId: 'u1',
    });
    await expect(refund(1.234, 'gift_card')).rejects.toThrow('MORE_THAN_CARD_PAID');
    await refund(0.5, 'gift_card'); // 1.15
    await expect(refund(0.5, 'gift_card')).rejects.toThrow('MORE_THAN_CARD_PAID');
    expect((await ReturnService.getRefundable(sale.id))[0]).toMatchObject({ quantityLeft: 0.734, amountLeft: 1.69 });
    await refund(0.734, 'cash');
    expect(await db.sales.get(sale.id)).toMatchObject({ status: 'refunded', refunded_amount: 2.84 });
  });

  it('cancels an unused gift card but not a used one', async () => {
    await cart().addGiftCard('GC1', 5, 'Gift card');
    const { sale } = await pay([{ method: 'cash', amount: 5 }]);
    const input = { saleId: sale.id, lines: [{ saleItemId: sale.items[0].id, quantity: 1, restock: true }], method: 'cash' as const, reason: 'changed_mind' as const, userId: 'u1' };
    await db.gift_cards.toCollection().modify({ balance: 4 });
    await expect(ReturnService.refundSale(input)).rejects.toThrow('GIFT_CARD_USED');
    expect(await db.returns.count()).toBe(0);
    await db.gift_cards.toCollection().modify({ balance: 5 });
    await ReturnService.refundSale(input);
    expect((await db.gift_cards.toArray())[0]).toMatchObject({ balance: 0, is_active: false });
  });
});
