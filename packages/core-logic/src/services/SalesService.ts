import { db, LocalSale, PayItForwardItem } from '../database/dexieDb';
import type { CartItem, PaymentMethod, SaleItem, SalePayment } from '../types';
import { includedTax, roundMoney, sumMoney } from '../utils/money';
import { BatchService } from './BatchService';
import { CommissionService } from './CommissionService';
import { GiftCardService } from './GiftCardService';
import { LocationService } from './LocationService';
import { LoyaltyService } from './LoyaltyService';
import type { StockMovementRecord } from './StockService';
import { TaxService } from './TaxService';

export interface CompleteSaleInput {
  workspaceId: string;
  /** Defaults to the first location of the workspace */
  locationId?: string;
  items: CartItem[];
  /**
   * Everything the customer paid with. Must add up to the total. For cash, `amount` is
   * what stays in the drawer, not what was handed over (see cashTendered).
   */
  payments: SalePayment[];
  /** Cash handed over, for the change on the receipt */
  cashTendered?: number;
  userId?: string;
  customerId?: string;
}

export interface CompletedSale {
  sale: LocalSale & { items: SaleItem[] };
  /** Stock left after the sale, for low-stock warnings. */
  stock: Array<{ productId: string; name: string; quantity: number }>;
}

/** What can go wrong at checkout. The screen maps these to a message. */
export type SaleErrorCode =
  | 'EMPTY_CART' | 'NEGATIVE_TOTAL' | 'PAYMENT_MISMATCH' | 'CUSTOMER_REQUIRED' | 'STORE_CREDIT_TOO_LOW'
  | 'GIFT_CARD_NOT_FOUND' | 'GIFT_CARD_INACTIVE' | 'GIFT_CARD_TOO_LOW' | 'GIFT_CARD_EXISTS' | 'GIFT_CARD_FOR_GIFT_CARD'
  | 'NO_DEBT_ACCOUNT' | 'CREDIT_LIMIT_EXCEEDED' | 'GIFT_ALREADY_GIVEN';
export class SaleError extends Error {
  constructor(readonly code: SaleErrorCode) {
    super(code);
    this.name = 'SaleError';
  }
}

const HEADER_METHODS: PaymentMethod[] = ['cash', 'card', 'food_voucher'];

/** Next number of a sequence, such as 000124. Call inside a transaction that includes sync_metadata. */
export async function nextNumber(key: string): Promise<string> {
  const row = await db.sync_metadata.get({ key });
  const next = Number(row?.value ?? 0) + 1;
  await db.sync_metadata.put({ ...row, key, value: String(next), updated_at: new Date() });
  return String(next).padStart(6, '0');
}

export const SalesService = {
  /**
   * Stores a paid cart: the sale and its items, stock and batches, gift cards sold and
   * spent, store credit, customer debt, gifts and promotion counters. Everything is
   * written in one transaction. If any part fails nothing is stored and a SaleError
   * (or the storage error) is thrown.
   */
  async completeSale(input: CompleteSaleInput): Promise<CompletedSale> {
    const { workspaceId, items, userId, customerId } = input;
    if (items.length === 0) throw new SaleError('EMPTY_CART');

    const total = sumMoney(items.map(item => item.subtotal));
    if (total < 0 || items.some(item => item.subtotal < 0)) throw new SaleError('NEGATIVE_TOTAL');

    const payments = input.payments
      .map(p => ({ ...p, amount: roundMoney(p.amount) }))
      .filter(p => p.amount !== 0);
    if (payments.some(p => p.amount < 0) || sumMoney(payments.map(p => p.amount)) !== total) {
      throw new SaleError('PAYMENT_MISMATCH');
    }

    const saleId = crypto.randomUUID();
    const now = new Date().toISOString();
    const saleItems: SaleItem[] = items.map(item => ({
      id: crypto.randomUUID(),
      sale_id: saleId,
      product_id: item.product.id,
      product_name_snapshot: item.variant ? `${item.product.name} (${item.variant.name})` : item.product.name,
      cost_snapshot: item.product.cost_price ?? 0,
      price_snapshot: item.priceOverride ?? item.product.sale_price,
      quantity: item.quantity,
      discount: item.discount,
      variant_id: item.variant?.id,
      promotion_id: item.appliedPromotionId,
      gift_card_number: item.giftCard && GiftCardService.normalizeCardNumber(item.giftCard.number),
      is_pay_it_forward: item.isPayItForward || undefined,
    }));

    const [first] = payments;
    const single = payments.length <= 1 ? HEADER_METHODS.find(m => m === (first?.method ?? 'cash')) : undefined;
    const cash = sumMoney(payments.filter(p => p.method === 'cash').map(p => p.amount));
    const tendered = input.cashTendered !== undefined && cash > 0 ? roundMoney(input.cashTendered) : undefined;

    const tables = [
      db.sales, db.sale_items, db.stock_movements, db.products, db.product_variants, db.pay_it_forward, db.customers,
      db.credit_transactions, db.gift_cards, db.promotions, db.customer_debt_accounts, db.debt_transactions,
      db.product_batches, db.batch_transactions, db.locations, db.tax_rules, db.sync_metadata,
    ];
    const completed = await db.transaction('rw', tables, async (): Promise<CompletedSale> => {
      const locationId = input.locationId || (await LocationService.getOrCreateDefaultLocation(workspaceId)).id;
      const { tax, rate, lineRates } = await taxOf(items, workspaceId);
      saleItems.forEach((item, i) => { item.tax_rate = lineRates[i]; });
      const sale: CompletedSale['sale'] = {
        id: saleId,
        workspace_id: workspaceId,
        location_id: locationId,
        user_id: userId,
        customer_id: customerId,
        total_amount: total,
        payment_method: single ?? 'split',
        payments,
        status: 'completed',
        created_at: now,
        receipt_number: await nextNumber('receipt_number'),
        tax_amount: tax,
        tax_rate: rate,
        cash_tendered: tendered,
        change_given: tendered === undefined ? undefined : Math.max(0, roundMoney(tendered - cash)),
        synced_at: '', // pending, see syncService
        items: saleItems,
        _synced: false,
        _dirty: true,
      };
      await db.sales.add(sale);
      await db.sale_items.bulkAdd(saleItems.map(item => ({ ...item, _synced: false })));
      // A gift left the stock when it was paid for, so handing it out moves nothing
      const leaving = saleItems.filter((_, i) => !items[i].redeemedFromPifId);
      const stock = await moveStock(leaving, sale, now);
      await updatePayItForward(items, customerId, now);
      await spend(payments, sale, now);
      await issueGiftCards(items, sale, now);
      for (const id of new Set(items.map(i => i.appliedPromotionId))) {
        if (id) await db.promotions.where('id').equals(id).modify(p => { p.times_used = (p.times_used ?? 0) + 1; p._dirty = true; p._synced = false; });
      }
      return { sale, stock };
    });

    // The sale is stored. Points and commission are extras and must not turn it into a failure.
    try {
      await LoyaltyService.processSale(completed.sale);
      if (userId) await CommissionService.recordForSale(completed.sale);
    } catch (error) {
      console.error('Points or commission were not recorded for sale', saleId, error);
    }
    return completed;
  },
};

/** VAT inside the total. `rate` is set when every line has the same one. */
async function taxOf(items: CartItem[], workspaceId: string) {
  // A gift card has no rate: the tax is due when it is spent
  const lineRates = await Promise.all(items.map(async item => (item.giftCard
    ? undefined
    : (await TaxService.getTaxRuleForProduct(workspaceId, item.product.id, item.product.category_id))?.rate ?? 20)));
  const taxable = items.filter(item => !item.giftCard);
  const rates = lineRates.filter((r): r is number => r !== undefined);
  const byRate = new Map<number, number>();
  taxable.forEach((item, i) => byRate.set(rates[i], (byRate.get(rates[i]) ?? 0) + item.subtotal));
  const tax = sumMoney([...byRate].map(([rate, amount]) => includedTax(amount, rate)));
  return { tax, rate: byRate.size === 1 ? rates[0] : undefined, lineRates };
}

/** Lines without a stocked product, such as a sold gift card, have no stock to move. */
async function moveStock(items: SaleItem[], sale: LocalSale, now: string): Promise<CompletedSale['stock']> {
  const levels = new Map<string, CompletedSale['stock'][number]>();
  for (const item of items) {
    if (item.gift_card_number) continue;
    const product = await db.products.get(item.product_id);
    if (!product) continue;

    const movement: StockMovementRecord = {
      id: crypto.randomUUID(),
      workspace_id: sale.workspace_id,
      location_id: sale.location_id,
      product_id: product.id,
      variant_id: item.variant_id,
      quantity_change: -item.quantity,
      reason: 'sale',
      reference_id: sale.id,
      created_at: now,
      synced_at: '',
      _synced: false,
    };
    await db.stock_movements.add(movement);

    const variant = item.variant_id ? await db.product_variants.get(item.variant_id) : undefined;
    const quantity = ((variant ?? product).stock_quantity ?? 0) - item.quantity;
    const change = { stock_quantity: quantity, updated_at: now, _synced: false, _dirty: true };
    if (variant) await db.product_variants.update(variant.id, change);
    else await db.products.update(product.id, change);
    levels.set(item.variant_id ?? product.id, { productId: product.id, name: item.product_name_snapshot, quantity });

    if (!variant) await BatchService.consumeFromBatches(product.id, item.quantity);
  }
  return [...levels.values()];
}

async function updatePayItForward(items: CartItem[], customerId: string | undefined, now: string) {
  const donated: PayItForwardItem[] = items
    .filter(item => item.isPayItForward)
    .flatMap(item => Array.from({ length: item.quantity }, () => ({
      id: crypto.randomUUID(),
      product_id: item.product.id,
      product_name: item.product.name,
      price: item.product.sale_price,
      status: 'available' as const,
      created_at: now,
      customer_id: customerId,
      _dirty: true,
    })));
  if (donated.length > 0) await db.pay_it_forward.bulkAdd(donated);

  for (const { redeemedFromPifId } of items) {
    if (!redeemedFromPifId) continue;
    // Another till or window may have handed it out in the meantime
    if ((await db.pay_it_forward.get(redeemedFromPifId))?.status !== 'available') throw new SaleError('GIFT_ALREADY_GIVEN');
    await db.pay_it_forward.update(redeemedFromPifId, { status: 'redeemed', redeemed_at: now, _dirty: true });
  }
}

/** Takes the money for every payment that is not cash, card or voucher. */
async function spend(payments: SalePayment[], sale: LocalSale, now: string) {
  for (const payment of payments) {
    if (payment.method === 'gift_card') await spendGiftCard(payment, sale, now);
    else if (payment.method === 'store_credit') await spendStoreCredit(payment.amount, sale, now);
    else if (payment.method === 'on_account') await chargeAccount(payment.amount, sale, now);
  }
}

async function spendGiftCard({ amount, reference }: SalePayment, sale: LocalSale, now: string) {
  if (sale.items?.some(item => item.gift_card_number)) throw new SaleError('GIFT_CARD_FOR_GIFT_CARD');
  const card = await GiftCardService.findByNumber(reference ?? '');
  if (!card) throw new SaleError('GIFT_CARD_NOT_FOUND');
  if (!card.is_active) throw new SaleError('GIFT_CARD_INACTIVE');
  const balance = roundMoney(card.balance - amount);
  if (balance < 0) throw new SaleError('GIFT_CARD_TOO_LOW');
  await db.gift_cards.update(card.id, { balance, last_used_date: now, _synced: false, _dirty: true });
}

async function issueGiftCards(items: CartItem[], sale: LocalSale, now: string) {
  for (const { giftCard } of items) {
    if (!giftCard) continue;
    const number = GiftCardService.normalizeCardNumber(giftCard.number);
    if (await GiftCardService.findByNumber(giftCard.number)) throw new SaleError('GIFT_CARD_EXISTS');
    await db.gift_cards.add({
      id: crypto.randomUUID(),
      workspace_id: sale.workspace_id,
      card_number: number,
      balance: roundMoney(giftCard.amount),
      original_amount: roundMoney(giftCard.amount),
      is_active: true,
      issued_date: now,
      issued_by_user_id: sale.user_id,
      sold_to_customer_id: sale.customer_id,
      created_at: now,
      _synced: false,
      _dirty: true,
    });
  }
}

async function spendStoreCredit(amount: number, sale: LocalSale, now: string) {
  if (!sale.customer_id) throw new SaleError('CUSTOMER_REQUIRED');
  const customer = await db.customers.get(sale.customer_id);
  const balance = roundMoney((customer?.credit_balance ?? 0) - amount);
  if (!customer || balance < 0) throw new SaleError('STORE_CREDIT_TOO_LOW');

  await db.credit_transactions.add({
    id: crypto.randomUUID(),
    workspace_id: sale.workspace_id,
    customer_id: customer.id,
    type: 'redeemed',
    amount,
    balance_after: balance,
    reason: 'Applied to purchase',
    reference_id: sale.id,
    created_at: now,
    _synced: false,
  });
  await db.customers.update(customer.id, { credit_balance: balance, _synced: false, _dirty: true });
}

async function chargeAccount(amount: number, sale: LocalSale, now: string) {
  if (!sale.customer_id) throw new SaleError('CUSTOMER_REQUIRED');
  const account = await db.customer_debt_accounts.where('customer_id').equals(sale.customer_id)
    .filter(a => a.workspace_id === sale.workspace_id && a.status === 'active').first();
  if (!account) throw new SaleError('NO_DEBT_ACCOUNT');
  const balance = roundMoney(account.current_balance + amount);
  if (account.credit_limit > 0 && balance > account.credit_limit) throw new SaleError('CREDIT_LIMIT_EXCEEDED');

  await db.debt_transactions.add({
    id: crypto.randomUUID(),
    workspace_id: sale.workspace_id,
    account_id: account.id,
    customer_id: sale.customer_id,
    type: 'charge',
    amount,
    balance_after: balance,
    reference_id: sale.id,
    reference_type: 'sale',
    created_by: sale.user_id ?? '',
    created_at: now,
    _synced: false,
    _dirty: true,
  });
  await db.customer_debt_accounts.update(account.id, { current_balance: balance, last_transaction_at: now, updated_at: now, _dirty: true });
}
