import { db, LocalReturn, LocalReturnItem, LocalSale } from '../database/dexieDb';
import type { Return, ReturnItem, ReturnStatus, ReturnReason, SaleItem } from '../types';
import { roundMoney, sumMoney, taxWeight } from '../utils/money';
import { DrawerService, salePayments } from './DrawerService';
import { GiftCardService } from './GiftCardService';
import { LoyaltyService } from './LoyaltyService';
import { nextNumber } from './SalesService';
import type { StockMovementRecord } from './StockService';
import { TaxService } from './TaxService';

export type RefundMethod = 'cash' | 'card' | 'store_credit' | 'gift_card' | 'on_account';

export interface RefundableLine {
  item: SaleItem;
  /** Units that were not returned yet */
  quantityLeft: number;
  /** What those units cost the customer after discounts */
  amountLeft: number;
}

export interface RefundInput {
  saleId: string;
  lines: Array<{ saleItemId: string; quantity: number; restock: boolean }>;
  method: RefundMethod;
  reason: ReturnReason;
  notes?: string;
  userId: string;
}

/** Codes thrown by refundSale as error messages: SALE_NOT_FOUND, NOTHING_TO_REFUND, TOO_MANY,
 *  CUSTOMER_REQUIRED, NO_GIFT_CARD, MORE_THAN_CARD_PAID, NO_DEBT_ACCOUNT, DEBT_TOO_LOW, GIFT_CARD_USED */
/** Weighed goods are sold in kilograms with three decimals */
const roundGrams = (quantity: number) => Math.round(quantity * 1000) / 1000;
const lineNet = (item: SaleItem) => roundMoney(item.price_snapshot * item.quantity - (item.discount ?? 0));

export const ReturnService = {
  /** The lines of a sale with what can still be returned. */
  async getRefundable(saleId: string): Promise<RefundableLine[]> {
    const items = await db.sale_items.where('sale_id').equals(saleId).toArray();
    const done = (await db.returns.where('original_sale_id').equals(saleId).toArray()).filter(r => r.status === 'completed');
    const returned = await db.return_items.where('return_id').anyOf(done.map(r => r.id)).toArray();
    return items.map(item => {
      const mine = returned.filter(r => r.original_sale_item_id === item.id);
      return {
        item,
        quantityLeft: roundGrams(item.quantity - mine.reduce((sum, r) => sum + r.quantity_returned, 0)),
        amountLeft: roundMoney(lineNet(item) - sumMoney(mine.map(r => r.subtotal))),
      };
    });
  },

  /** What returning some units of a line gives back. The last unit takes the rounding rest. */
  refundAmount(line: RefundableLine, quantity: number): number {
    if (quantity >= line.quantityLeft) return line.amountLeft;
    return Math.min(line.amountLeft, roundMoney((lineNet(line.item) * quantity) / line.item.quantity));
  },

  /**
   * Refunds all or part of a sale in one transaction: the return, stock, the money back
   * (drawer, card, store credit, gift card or customer account) and the loyalty points.
   */
  async refundSale(input: RefundInput): Promise<Return> {
    const now = new Date().toISOString();
    const tables = [
      ...DrawerService.tables, db.return_items, db.sale_items, db.products, db.product_variants, db.stock_movements, db.customers,
      db.credit_transactions, db.gift_cards, db.promotions, db.pay_it_forward, db.customer_debt_accounts, db.debt_transactions, db.sync_metadata,
    ];
    return db.transaction('rw', tables, async () => {
      const sale = await db.sales.get(input.saleId);
      if (!sale || sale.status === 'void') throw new Error('SALE_NOT_FOUND');
      const refundable = await this.getRefundable(sale.id);
      // The same item can be listed twice: each entry only gets what the ones before it left
      const taken = new Map<string, { quantity: number; amount: number }>();
      const chosen = input.lines.map(l => ({ ...l, quantity: roundGrams(l.quantity) })).filter(l => l.quantity > 0).map(({ saleItemId, quantity, restock }) => {
        const line = refundable.find(r => r.item.id === saleItemId);
        const used = taken.get(saleItemId) ?? { quantity: 0, amount: 0 };
        if (!line || quantity > roundGrams(line.quantityLeft - used.quantity)) throw new Error('TOO_MANY');
        const amount = this.refundAmount({
          ...line,
          quantityLeft: roundGrams(line.quantityLeft - used.quantity),
          amountLeft: roundMoney(line.amountLeft - used.amount),
        }, quantity);
        taken.set(saleItemId, { quantity: used.quantity + quantity, amount: roundMoney(used.amount + amount) });
        return { line, quantity, restock, amount };
      });
      const total = sumMoney(chosen.map(c => c.amount));
      if (chosen.length === 0) throw new Error('NOTHING_TO_REFUND');

      // VAT is shared out over the refunded total so far, so that several partial
      // refunds add up to exactly the VAT of the sale
      const goods = (rows: Array<{ item: SaleItem; amount: number }>) => sumMoney(rows.filter(r => !r.item.gift_card_number).map(r => r.amount));
      const sold = refundable.filter(r => !r.item.gift_card_number);
      const weight = taxWeight(sold.map(r => r.item));
      const all = sold.reduce((sum, r) => sum + weight(r.item, lineNet(r.item)), 0);
      const taxUpTo = (part: number) => (all === 0 ? 0 : roundMoney(((sale.tax_amount ?? 0) * part) / all));
      let running = sold.reduce((sum, r) => sum + weight(r.item, roundMoney(lineNet(r.item) - r.amountLeft)), 0);
      const taxes = chosen.map(c => {
        const from = running;
        if (!c.line.item.gift_card_number) running += weight(c.line.item, c.amount);
        return roundMoney(taxUpTo(running) - taxUpTo(from));
      });
      const tax = sumMoney(taxes);

      const record: LocalReturn = {
        id: crypto.randomUUID(),
        workspace_id: sale.workspace_id,
        location_id: sale.location_id,
        original_sale_id: sale.id,
        user_id: input.userId,
        return_number: `R-${await nextNumber('return_number')}`,
        status: 'completed',
        reason: input.reason,
        notes: input.notes,
        subtotal: roundMoney(total - tax),
        tax_amount: tax,
        total_refund: total,
        refund_method: input.method,
        created_at: now,
        completed_at: now,
        _synced: false,
        _dirty: true,
      };
      await db.returns.add(record);

      for (const [index, c] of chosen.entries()) {
        const { item } = c.line;
        const restock = c.restock && !item.gift_card_number;
        await db.return_items.add({
          id: crypto.randomUUID(),
          return_id: record.id,
          original_sale_item_id: item.id,
          product_id: item.product_id,
          product_name: item.product_name_snapshot,
          quantity_returned: c.quantity,
          unit_price: roundMoney(lineNet(item) / item.quantity),
          tax_amount: taxes[index],
          subtotal: c.amount, // what the customer gets back for this line, VAT included
          restock,
          condition: c.restock ? 'resellable' : 'damaged',
          _synced: false,
          _dirty: true,
        });
        if (item.gift_card_number) {
          const card = await GiftCardService.findByNumber(item.gift_card_number);
          if (!card || card.balance !== card.original_amount) throw new Error('GIFT_CARD_USED');
          await db.gift_cards.update(card.id, { balance: 0, is_active: false, _synced: false, _dirty: true });
        }
        if (item.is_pay_it_forward) {
          if (!Number.isInteger(c.quantity)) throw new Error('TOO_MANY');
          // The gift leaves the shelf again, unless somebody already had it
          const waiting = await db.pay_it_forward
            .filter((g) => g.product_id === item.product_id && g.created_at === sale.created_at && g.status === 'available').toArray();
          if (waiting.length < c.quantity) throw new Error('GIFT_ALREADY_GIVEN');
          for (const gift of waiting.slice(0, c.quantity)) await db.pay_it_forward.update(gift.id, { status: 'cancelled', _synced: false, _dirty: true });
        }
        if (restock) await putBack(item, c.quantity, record, now);
      }

      await payBack(sale, record, input, now);

      const refunded = roundMoney((sale.refunded_amount ?? 0) + total);
      const left = roundGrams(refundable.reduce((sum, r) => sum + r.quantityLeft, 0) - chosen.reduce((sum, c) => sum + c.quantity, 0));
      await db.sales.update(sale.id, {
        refunded_amount: refunded,
        status: left <= 0 ? 'refunded' : sale.status,
        _synced: false,
        _dirty: true,
      });
      // A sale given back in full did not use up its offers
      if (left <= 0) {
        for (const id of new Set(refundable.map(r => r.item.promotion_id))) {
          if (id) await db.promotions.where('id').equals(id).modify(p => { p.times_used = Math.max(0, (p.times_used ?? 0) - 1); p._dirty = true; p._synced = false; });
        }
      }
      if (sale.customer_id) {
        await LoyaltyService.reverse(
          sale.customer_id,
          goods(chosen.map(c => ({ item: c.line.item, amount: c.amount }))),
          goods(refundable.map(r => ({ item: r.item, amount: r.amountLeft }))),
        );
      }
      return record;
    });
  },

  /**
   * Generate a unique return number
   */
  generateReturnNumber(): string {
    const random4 = Math.floor(1000 + Math.random() * 9000);
    return `RET-${Date.now()}-${random4}`;
  },

  /**
   * Create a return record with its items
   */
  async createReturn(data: {
    workspaceId: string;
    locationId?: string;
    originalSaleId: string;
    userId: string;
    reason: string;
    notes?: string;
    items: Array<{
      originalSaleItemId: string;
      productId: string;
      productName: string;
      quantityReturned: number;
      unitPrice: number;
      restock?: boolean;
      condition?: string;
    }>;
    refundMethod: string;
  }): Promise<Return> {
    const now = new Date().toISOString();
    const returnNumber = this.generateReturnNumber();
    const returnId = crypto.randomUUID();

    let subtotal = 0;
    let totalTax = 0;
    const returnItems: LocalReturnItem[] = [];

    for (const item of data.items) {
      const itemSubtotal = item.quantityReturned * item.unitPrice;
      subtotal += itemSubtotal;

      // Calculate tax for this item
      let itemTax = 0;
      const taxRule = await TaxService.getTaxRuleForProduct(
        data.workspaceId,
        item.productId
      );
      if (taxRule) {
        itemTax = TaxService.calculateTax(itemSubtotal, taxRule);
      } else {
        // Fallback: 20% exclusive
        itemTax = itemSubtotal * 0.2;
      }
      totalTax += itemTax;

      const returnItem: LocalReturnItem = {
        id: crypto.randomUUID(),
        return_id: returnId,
        original_sale_item_id: item.originalSaleItemId,
        product_id: item.productId,
        product_name: item.productName,
        quantity_returned: item.quantityReturned,
        unit_price: item.unitPrice,
        tax_amount: Math.round(itemTax * 100) / 100,
        subtotal: itemSubtotal,
        restock: item.restock ?? true,
        condition: (item.condition as 'resellable' | 'damaged' | 'defective') || 'resellable',
        _synced: false,
        _dirty: true,
      };

      returnItems.push(returnItem);

      // Restock inventory if requested
      if (returnItem.restock) {
        const product = await db.products.get(item.productId);
        if (product) {
          await db.products.update(item.productId, {
            stock_quantity: product.stock_quantity + item.quantityReturned,
            _dirty: true,
            _synced: false,
          });
        }
      }
    }

    const totalRefund = Math.round((subtotal + totalTax) * 100) / 100;

    const returnRecord: LocalReturn = {
      id: returnId,
      workspace_id: data.workspaceId,
      location_id: data.locationId,
      original_sale_id: data.originalSaleId,
      user_id: data.userId,
      return_number: returnNumber,
      status: 'pending',
      reason: data.reason as ReturnReason,
      notes: data.notes,
      subtotal: Math.round(subtotal * 100) / 100,
      tax_amount: Math.round(totalTax * 100) / 100,
      total_refund: totalRefund,
      refund_method: data.refundMethod as 'cash' | 'card' | 'store_credit' | 'original_method',
      created_at: now,
      _synced: false,
      _dirty: true,
    };

    await db.returns.add(returnRecord);

    for (const item of returnItems) {
      await db.return_items.add(item);
    }

    return returnRecord;
  },

  /**
   * Approve a return
   */
  async approveReturn(returnId: string, approvedBy: string): Promise<void> {
    const returnRecord = await db.returns.get(returnId);
    if (!returnRecord) throw new Error('Return not found');

    await db.returns.update(returnId, {
      status: 'approved' as ReturnStatus,
      approved_by: approvedBy,
      _dirty: true,
      _synced: false,
    });
  },

  /**
   * Complete a return
   */
  async completeReturn(returnId: string): Promise<void> {
    const returnRecord = await db.returns.get(returnId);
    if (!returnRecord) throw new Error('Return not found');

    await db.returns.update(returnId, {
      status: 'completed' as ReturnStatus,
      completed_at: new Date().toISOString(),
      _dirty: true,
      _synced: false,
    });
  },

  /**
   * Reject a return and reverse restocked inventory
   */
  async rejectReturn(returnId: string): Promise<void> {
    const returnRecord = await db.returns.get(returnId);
    if (!returnRecord) throw new Error('Return not found');

    // Reverse restocked items
    const items = await db.return_items
      .where('return_id')
      .equals(returnId)
      .toArray();

    for (const item of items) {
      if (item.restock) {
        const product = await db.products.get(item.product_id);
        if (product) {
          await db.products.update(item.product_id, {
            stock_quantity: product.stock_quantity - item.quantity_returned,
            _dirty: true,
            _synced: false,
          });
        }
      }
    }

    await db.returns.update(returnId, {
      status: 'rejected' as ReturnStatus,
      _dirty: true,
      _synced: false,
    });
  },

  /**
   * Get a return record by ID
   */
  async getReturn(id: string): Promise<Return | undefined> {
    return await db.returns.get(id);
  },

  /**
   * Get all return items for a return
   */
  async getReturnItems(returnId: string): Promise<ReturnItem[]> {
    return await db.return_items
      .where('return_id')
      .equals(returnId)
      .toArray();
  },

  /**
   * Get all returns for a workspace ordered by created_at desc
   */
  async getReturnsByWorkspace(workspaceId: string): Promise<Return[]> {
    const returns = await db.returns
      .where('workspace_id')
      .equals(workspaceId)
      .filter(r => !r._deleted)
      .toArray();

    returns.sort((a, b) => {
      const dateA = new Date(a.created_at || '').getTime();
      const dateB = new Date(b.created_at || '').getTime();
      return dateB - dateA;
    });

    return returns;
  },

  /**
   * Get all returns for a given original sale
   */
  async getReturnBySale(saleId: string): Promise<Return[]> {
    return await db.returns
      .where('original_sale_id')
      .equals(saleId)
      .toArray();
  },
};

async function putBack(item: SaleItem, quantity: number, record: LocalReturn, now: string) {
  const variant = item.variant_id ? await db.product_variants.get(item.variant_id) : undefined;
  const product = await db.products.get(item.product_id);
  if (!product && !variant) return;
  const movement: StockMovementRecord = {
    id: crypto.randomUUID(),
    workspace_id: record.workspace_id,
    location_id: record.location_id,
    product_id: item.product_id,
    variant_id: item.variant_id,
    quantity_change: quantity,
    reason: 'return',
    reference_id: record.id,
    created_at: now,
    synced_at: '',
    _synced: false,
  };
  await db.stock_movements.add(movement);
  const change = (stock: number | undefined) => ({ stock_quantity: (stock ?? 0) + quantity, updated_at: now, _synced: false, _dirty: true });
  if (variant) await db.product_variants.update(variant.id, change(variant.stock_quantity));
  else if (product) await db.products.update(product.id, change(product.stock_quantity));
}

async function payBack(sale: LocalSale, record: LocalReturn, input: RefundInput, now: string) {
  const amount = record.total_refund;
  if (amount === 0) return; // a gift from the pay-it-forward shelf came back
  const customer = sale.customer_id ? await db.customers.get(sale.customer_id) : undefined;

  if (input.method === 'store_credit') {
    if (!customer) throw new Error('CUSTOMER_REQUIRED');
    const balance = roundMoney((customer.credit_balance ?? 0) + amount);
    await db.credit_transactions.add({
      id: crypto.randomUUID(), workspace_id: sale.workspace_id, customer_id: customer.id, type: 'issued', amount, balance_after: balance,
      reason: record.return_number, reference_id: record.id, created_by: input.userId, created_at: now, _synced: false,
    });
    await db.customers.update(customer.id, { credit_balance: balance, _synced: false, _dirty: true });
  } else if (input.method === 'gift_card') {
    const number = salePayments(sale).find(p => p.method === 'gift_card')?.reference;
    const card = number ? await GiftCardService.findByNumber(number) : undefined;
    // A card that was blocked stays blocked: give the money back another way
    if (!card || !card.is_active) throw new Error('NO_GIFT_CARD');
    const paid = sumMoney(salePayments(sale).filter(p => p.method === 'gift_card' && p.reference === number).map(p => p.amount));
    const earlier = await db.returns.where('original_sale_id').equals(sale.id)
      .filter(r => r.status === 'completed' && r.refund_method === 'gift_card' && r.id !== record.id).toArray();
    if (amount > roundMoney(paid - sumMoney(earlier.map(r => r.total_refund)))) throw new Error('MORE_THAN_CARD_PAID');
    await db.gift_cards.update(card.id, { balance: roundMoney(card.balance + amount), is_active: true, _synced: false, _dirty: true });
  } else if (input.method === 'on_account') {
    const account = customer && await db.customer_debt_accounts.where('customer_id').equals(customer.id).filter(a => a.status !== 'closed').first();
    if (!account) throw new Error('NO_DEBT_ACCOUNT');
    const balance = roundMoney(account.current_balance - amount);
    if (balance < 0) throw new Error('DEBT_TOO_LOW');
    await db.debt_transactions.add({
      id: crypto.randomUUID(), workspace_id: sale.workspace_id, account_id: account.id, customer_id: account.customer_id, type: 'payment',
      amount: -amount, balance_after: balance, reference_id: record.id, reference_type: 'return', created_by: input.userId, created_at: now,
      _synced: false, _dirty: true,
    });
    await db.customer_debt_accounts.update(account.id, { current_balance: balance, last_transaction_at: now, updated_at: now, _dirty: true });
  }

  // Cash leaves the drawer. The other methods are booked for the daily report only.
  await DrawerService.recordMovement({
    workspaceId: sale.workspace_id, type: 'refund', source: 'return', amount, method: input.method,
    reason: record.return_number, referenceId: record.id, userId: input.userId,
  });
}
