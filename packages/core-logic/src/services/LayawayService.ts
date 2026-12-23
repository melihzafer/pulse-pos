import { db, type LocalLayawayOrder, type LocalSale } from '../database/dexieDb';
import type {
  CashTransaction, Customer, LayawayOrder, LayawayOrderItem, LayawayOrderStatus, LayawayPayment, Product, SaleItem,
} from '../types';
import { includedTax, roundMoney, sumMoney } from '../utils/money';
import { BatchService } from './BatchService';
import { CommissionService } from './CommissionService';
import { DrawerService } from './DrawerService';
import { LocationService } from './LocationService';
import { LoyaltyService } from './LoyaltyService';
import { nextNumber } from './SalesService';
import { useSettingsStore } from '../store/settingsStore';
import { TaxService } from './TaxService';

export const LAYAWAY = {
  minDepositPercent: 20,
  restockingFeePercent: 10,
} as const;

export type LayawayTender = 'cash' | 'card';

/** What can go wrong. The screen maps these to a message. */
export type LayawayErrorCode =
  | 'NOT_FOUND' | 'NOT_ACTIVE' | 'NO_ITEMS' | 'INVALID_AMOUNT' | 'INVALID_PERCENT' | 'DEPOSIT_TOO_LOW'
  | 'OVERPAYMENT' | 'PRODUCT_NOT_FOUND' | 'NOT_ENOUGH_STOCK' | 'BALANCE_DUE';
export class LayawayError extends Error {
  constructor(readonly code: LayawayErrorCode, message: string = code) {
    super(message);
    this.name = 'LayawayError';
  }
}

export interface PaymentOptions {
  method?: LayawayTender;
  notes?: string;
  userId?: string;
}

export interface CancelOptions {
  /** false gives everything back */
  applyRestockingFee?: boolean;
  refundMethod?: LayawayTender;
  userId?: string;
}

const tables = () => [
  db.layaway_orders, db.layaway_order_items, db.layaway_payments, db.products, db.stock_movements, db.tax_rules,
  db.product_batches, db.batch_transactions, db.sale_items, db.sync_metadata, db.locations, ...DrawerService.tables,
];

const dirty = { _dirty: true, _synced: false } as const;

async function activeOrder(layawayId: string): Promise<LocalLayawayOrder> {
  const order = await db.layaway_orders.get(layawayId);
  if (!order || order._deleted) throw new LayawayError('NOT_FOUND', 'Layaway order not found');
  if (order.status !== 'active') throw new LayawayError('NOT_ACTIVE', 'This layaway order is not active');
  return order;
}

/**
 * The goods are handed over: they leave their batches now. While only reserved they stay
 * in them, so that cancelling has nothing to put back.
 */
async function handOver(layawayId: string) {
  const items = await db.layaway_order_items.where('layaway_id').equals(layawayId).toArray();
  for (const item of items) {
    // Lowering the stock trims the batches, reserved units included: only take what they
    // still hold beyond the shelf and the goods reserved for other orders
    const batches = await db.product_batches.where('product_id').equals(item.product_id).filter((b) => !b._deleted).toArray();
    const held = batches.reduce((sum, b) => sum + b.quantity, 0);
    const stock = Math.max((await db.products.get(item.product_id))?.stock_quantity ?? 0, 0);
    const others = await db.layaway_order_items.filter((i) => i.product_id === item.product_id && i.layaway_id !== layawayId).toArray();
    const orders = await db.layaway_orders.bulkGet(others.map((i) => i.layaway_id));
    const reserved = others.reduce((sum, i, n) => sum + (orders[n]?.status === 'active' ? i.quantity : 0), 0);
    const take = Math.round(Math.min(item.quantity, Math.max(0, held - stock - reserved)) * 1000) / 1000;
    if (take > 0) await BatchService.consumeFromBatches(item.product_id, take);
  }
}

/**
 * A finished layaway is a sale: it shows in sales, VAT and points from the day the goods
 * leave. The money is already in the drawer and the goods left stock when reserved, so
 * nothing is booked a second time: the payment is marked as `layaway`.
 */
async function recordSale(order: LocalLayawayOrder): Promise<LocalSale> {
  const items = await db.layaway_order_items.where('layaway_id').equals(order.id).toArray();
  const saleId = crypto.randomUUID();
  const now = new Date().toISOString();
  const lines: SaleItem[] = [];
  for (const item of items) {
    const product = await db.products.get(item.product_id);
    const rule = await TaxService.getTaxRuleForProduct(order.workspace_id, item.product_id, product?.category_id);
    lines.push({
      id: crypto.randomUUID(),
      sale_id: saleId,
      product_id: item.product_id,
      product_name_snapshot: item.product_name,
      cost_snapshot: product?.cost_price ?? 0,
      price_snapshot: item.unit_price,
      quantity: item.quantity,
      tax_rate: rule?.rate ?? 20,
    });
  }
  const sale = {
    id: saleId,
    workspace_id: order.workspace_id,
    location_id: useSettingsStore.getState().locationId || (await LocationService.getOrCreateDefaultLocation(order.workspace_id)).id,
    user_id: order.user_id,
    customer_id: order.customer_id,
    total_amount: order.total,
    payment_method: 'split' as const,
    payments: [{ method: 'layaway' as const, amount: order.total, reference: order.order_number }],
    status: 'completed' as const,
    created_at: now,
    receipt_number: await nextNumber('receipt_number'),
    tax_amount: order.tax,
    synced_at: '',
    items: lines,
    ...dirty,
  };
  await db.sales.add(sale);
  await db.sale_items.bulkAdd(lines.map((line) => ({ ...line, _synced: false })));
  return sale;
}

/** Points and commission are extras: a failure must not undo the handover */
async function rewardSale(sale: LocalSale | undefined) {
  if (!sale) return;
  try {
    await LoyaltyService.processSale(sale);
    if (sale.user_id) await CommissionService.recordForSale(sale);
  } catch (error) {
    console.error('Points or commission were not recorded for sale', sale.id, error);
  }
}

/** Books one payment. Call inside a transaction over `tables()`. */
async function applyPayment(
  order: LocalLayawayOrder, amount: number, options: PaymentOptions, done: { sale?: LocalSale },
): Promise<LayawayPayment> {
  if (!(amount > 0)) throw new LayawayError('INVALID_AMOUNT', 'Enter an amount above zero');
  if (amount > order.balance_due) throw new LayawayError('OVERPAYMENT', 'The amount is more than what is left to pay');

  const now = new Date().toISOString();
  const method = options.method ?? 'cash';
  const payment: LayawayPayment = {
    id: crypto.randomUUID(),
    layaway_id: order.id,
    amount,
    payment_date: now,
    payment_method: method,
    notes: options.notes,
  };
  await db.layaway_payments.add({ ...payment, _synced: false });
  await DrawerService.recordMovement({
    workspaceId: order.workspace_id,
    type: 'pay_in',
    source: 'layaway',
    method,
    amount,
    reason: order.order_number,
    referenceId: order.id,
    userId: options.userId,
  });

  const balance = roundMoney(order.balance_due - amount);
  await db.layaway_orders.update(order.id, {
    balance_due: balance,
    ...(balance === 0 && { status: 'completed' as const, completed_at: now }),
    ...dirty,
  });
  if (balance === 0) {
    await handOver(order.id);
    done.sale = await recordSale(order);
  }
  return payment;
}

async function moveReserved(order: LayawayOrder, item: LayawayOrderItem, change: number, note: string, now: string) {
  const product = await db.products.get(item.product_id);
  if (!product) return;
  await db.products.update(product.id, { stock_quantity: product.stock_quantity + change, updated_at: now, ...dirty });
  await db.stock_movements.add({
    id: crypto.randomUUID(),
    workspace_id: order.workspace_id,
    product_id: product.id,
    quantity_change: change,
    reason: 'correction', // the movement types have no layaway reservation
    reference_id: order.id,
    created_at: now,
    adjustment_reason: 'other',
    adjustment_notes: note,
    _synced: false,
  });
}

export class LayawayService {
  /** LAY-001, LAY-002 and so on. Deleted orders keep their number. */
  static async generateLayawayNumber(workspaceId: string): Promise<string> {
    const existing = await db.layaway_orders.where('workspace_id').equals(workspaceId).toArray();
    const last = existing.reduce((max, o) => Math.max(max, Number(/^LAY-(\d+)$/.exec(o.order_number)?.[1] ?? 0)), 0);
    return `LAY-${String(last + 1).padStart(3, '0')}`;
  }

  /** The smallest first payment for an order of this total. */
  static minimumDeposit(total: number, percent: number = LAYAWAY.minDepositPercent): number {
    // A percentage of a few cents rounds to nothing, but something has to be paid
    return total > 0 ? Math.min(total, Math.max(0.01, roundMoney(total * (percent / 100)))) : 0;
  }

  /** What cancelling gives back and what the shop keeps. */
  static cancellation(order: Pick<LayawayOrder, 'total' | 'balance_due' | 'restocking_fee_percent'>, applyFee = true) {
    const paid = Math.max(0, roundMoney(order.total - order.balance_due));
    const fee = applyFee ? roundMoney(paid * ((order.restocking_fee_percent ?? LAYAWAY.restockingFeePercent) / 100)) : 0;
    return { paid, fee, refund: roundMoney(paid - fee) };
  }

  /**
   * Reserves the goods and takes the first payment, all or nothing. Prices include VAT,
   * so the total is the sum of the lines.
   */
  static async createLayawayOrder(
    workspaceId: string,
    data: {
      customerId: string;
      userId: string;
      items: Array<{ productId: string; quantity: number; unitPrice: number }>;
      depositAmount: number;
      paymentMethod?: LayawayTender;
      depositPercentage?: number;
      restockingFeePercent?: number;
      notes?: string;
    }
  ): Promise<{ order: LayawayOrder; items: LayawayOrderItem[]; payment: LayawayPayment }> {
    if (data.items.length === 0) throw new LayawayError('NO_ITEMS', 'Add at least one product');
    if (data.items.some(i => !(i.quantity > 0) || !(i.unitPrice >= 0))) throw new LayawayError('INVALID_AMOUNT', 'Check the quantities');
    const percent = data.depositPercentage ?? LAYAWAY.minDepositPercent;
    const feePercent = data.restockingFeePercent ?? LAYAWAY.restockingFeePercent;
    // Written so that NaN fails the check too: every comparison with NaN is false
    if (!(percent >= LAYAWAY.minDepositPercent && percent <= 100) || !(feePercent >= 0 && feePercent <= 100)) {
      throw new LayawayError('INVALID_PERCENT', 'Percentages must be between their limits');
    }

    const done: { sale?: LocalSale } = {};
    const created = await db.transaction('rw', tables(), async () => {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const orderNumber = await this.generateLayawayNumber(workspaceId);
      const items: LayawayOrderItem[] = [];
      const taxes: number[] = [];
      const reserved = new Map<string, number>();
      const products: Product[] = [];

      for (const line of data.items) {
        const product = await db.products.get(line.productId);
        if (!product || product._deleted) throw new LayawayError('PRODUCT_NOT_FOUND', `Product ${line.productId} not found`);
        const wanted = (reserved.get(product.id) ?? 0) + line.quantity;
        if (wanted > product.stock_quantity) throw new LayawayError('NOT_ENOUGH_STOCK', `Not enough stock of ${product.name}`);
        reserved.set(product.id, wanted);
        products.push(product);

        const subtotal = roundMoney(line.quantity * line.unitPrice);
        const rate = (await TaxService.getTaxRuleForProduct(workspaceId, product.id, product.category_id))?.rate ?? 20;
        taxes.push(includedTax(subtotal, rate));
        items.push({
          id: crypto.randomUUID(),
          layaway_id: id,
          product_id: product.id,
          product_name: product.name,
          quantity: line.quantity,
          unit_price: roundMoney(line.unitPrice),
          subtotal,
        });
      }

      const total = sumMoney(items.map(i => i.subtotal));
      const tax = sumMoney(taxes);
      const deposit = roundMoney(data.depositAmount);
      const minimum = this.minimumDeposit(total, percent);
      if (deposit < minimum) throw new LayawayError('DEPOSIT_TOO_LOW', `Deposit must be at least ${percent}% (${minimum.toFixed(2)} EUR)`);
      if (deposit > total) throw new LayawayError('OVERPAYMENT', 'The deposit is more than the total');

      const order: LocalLayawayOrder = {
        id,
        workspace_id: workspaceId,
        order_number: orderNumber,
        customer_id: data.customerId,
        user_id: data.userId,
        status: 'active',
        subtotal: roundMoney(total - tax),
        tax,
        total,
        deposit_amount: deposit,
        balance_due: total,
        deposit_percentage: percent,
        restocking_fee_percent: feePercent,
        notes: data.notes,
        created_at: now,
        ...dirty,
      };
      await db.layaway_orders.add(order);
      await db.layaway_order_items.bulkAdd(items.map(item => ({ ...item, _synced: false })));
      for (const item of items) await moveReserved(order, item, -item.quantity, `Layaway reservation: ${orderNumber}`, now);

      const payment = await applyPayment(order, deposit, { method: data.paymentMethod, userId: data.userId }, done);
      const saved = await db.layaway_orders.get(id);
      return { order: saved ?? order, items, payment };
    });
    await rewardSale(done.sale);
    return created;
  }

  /** Takes money towards an order. Paying the last cent completes it. */
  static async recordPayment(layawayId: string, amount: number, options: PaymentOptions = {}): Promise<LayawayPayment> {
    const done: { sale?: LocalSale } = {};
    const payment = await db.transaction('rw', tables(), async () => applyPayment(await activeOrder(layawayId), roundMoney(amount), options, done));
    await rewardSale(done.sale);
    return payment;
  }

  /** Closes an order that has nothing left to pay. The goods left stock when they were reserved. */
  static async completeLayaway(layawayId: string): Promise<void> {
    const sale = await db.transaction('rw', tables(), async () => {
      const order = await activeOrder(layawayId);
      if (order.balance_due > 0) throw new LayawayError('BALANCE_DUE', 'There is still money to pay');
      await db.layaway_orders.update(layawayId, { status: 'completed', completed_at: new Date().toISOString(), ...dirty });
      await handOver(layawayId);
      return recordSale(order);
    });
    await rewardSale(sale);
  }

  /** Puts the goods back and pays back what was paid, less the fee, all or nothing. */
  static async cancelLayaway(
    layawayId: string,
    options: CancelOptions = {}
  ): Promise<{ refundAmount: number; fee: number; paid: number }> {
    return db.transaction('rw', tables(), async () => {
      const order = await activeOrder(layawayId);
      const now = new Date().toISOString();
      const { paid, fee, refund } = this.cancellation(order, options.applyRestockingFee ?? true);

      await db.layaway_orders.update(layawayId, { status: 'cancelled', cancelled_at: now, ...dirty });
      const items = await db.layaway_order_items.where('layaway_id').equals(layawayId).toArray();
      for (const item of items) await moveReserved(order, item, item.quantity, `Layaway cancelled: ${order.order_number}`, now);

      if (refund > 0) {
        await DrawerService.recordMovement({
          workspaceId: order.workspace_id,
          type: 'refund',
          source: 'layaway',
          method: options.refundMethod ?? 'cash',
          amount: refund,
          reason: order.order_number,
          referenceId: order.id,
          userId: options.userId,
        });
      }
      return { refundAmount: refund, fee, paid };
    });
  }

  /** Newest first */
  static async getLayawayOrders(
    workspaceId: string,
    filters?: { status?: LayawayOrderStatus; customerId?: string }
  ): Promise<LayawayOrder[]> {
    const orders = await db.layaway_orders
      .where('workspace_id')
      .equals(workspaceId)
      .filter(o => !o._deleted
        && (!filters?.status || o.status === filters.status)
        && (!filters?.customerId || o.customer_id === filters.customerId))
      .toArray();
    return orders.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  static async getLayawayOrderById(layawayId: string): Promise<{
    order: LayawayOrder;
    items: LayawayOrderItem[];
    payments: LayawayPayment[];
    refunds: CashTransaction[];
    customer: Customer | undefined;
  } | null> {
    const order = await db.layaway_orders.get(layawayId);
    if (!order || order._deleted) return null;

    const items = await db.layaway_order_items.where('layaway_id').equals(layawayId).toArray();
    const payments = await this.getPaymentHistory(layawayId);
    const refunds = await db.cash_transactions
      .where('workspace_id')
      .equals(order.workspace_id)
      .filter(m => m.reference_id === layawayId && m.type === 'refund')
      .toArray();
    return { order, items, payments, refunds, customer: await db.customers.get(order.customer_id) };
  }

  /** Oldest first */
  static async getPaymentHistory(layawayId: string): Promise<LayawayPayment[]> {
    const payments = await db.layaway_payments.where('layaway_id').equals(layawayId).toArray();
    return payments.sort((a, b) => a.payment_date.localeCompare(b.payment_date));
  }

  static async getLayawayStats(workspaceId: string): Promise<{
    activeOrders: number;
    totalValue: number;
    totalCollected: number;
    totalOutstanding: number;
  }> {
    const active = await this.getLayawayOrders(workspaceId, { status: 'active' });
    const totalValue = sumMoney(active.map(o => o.total));
    const totalOutstanding = sumMoney(active.map(o => o.balance_due));
    return { activeOrders: active.length, totalValue, totalCollected: roundMoney(totalValue - totalOutstanding), totalOutstanding };
  }
}
