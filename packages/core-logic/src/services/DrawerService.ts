import { db, LocalSale, LocalShift } from '../database/dexieDb';
import type { CashTransaction, CashTransactionType, SalePayment, Tender } from '../types';
import { includedTax, roundMoney, sumMoney } from '../utils/money';

/** What a sale was paid with. Sales stored before payments were itemised fall back to their method. */
export function salePayments(sale: Pick<LocalSale, 'payments' | 'payment_method' | 'total_amount'>): SalePayment[] {
  if (sale.payments?.length) return sale.payments;
  const method: Tender = sale.payment_method === 'split' ? 'cash' : sale.payment_method;
  return [{ method, amount: sale.total_amount }];
}

/** VAT inside a sale. Sales stored before it was recorded are estimated with `rate`. */
export function saleTax(sale: Pick<LocalSale, 'tax_amount' | 'total_amount'>, rate: number): number {
  return sale.tax_amount ?? includedTax(sale.total_amount, rate);
}

export interface PeriodSummary {
  salesCount: number;
  itemsSold: number;
  /** Before discounts */
  gross: number;
  discounts: number;
  /** Total charged. Gift cards sold are money received in advance and listed on their own. */
  sales: number;
  giftCardsSold: number;
  /** Gift cards given back in the period, already taken off `giftCardsSold` */
  giftCardsReturned: number;
  /** VAT inside layaway money taken in the period, less that of cancelled orders: due when paid */
  layawayTax: number;
  /** VAT of layaways handed over in the period that was already due when they were paid */
  layawayTaxSettled: number;
  /** What is owed for the period: sales VAT, plus the layaway VAT, less what was owed before */
  taxDue: number;
  refunds: number;
  /** sales - refunds */
  net: number;
  /** VAT contained in the sales, minus the VAT of refunds */
  tax: number;
  averageSale: number;
  /** Sales by payment method, before refunds */
  byMethod: Partial<Record<Tender, number>>;
  /** Money collected outside of sales, any method */
  layawayPayments: number;
  debtPayments: number;
  cash: {
    opening: number;
    sales: number;
    /** Layaway and debt payments received in cash */
    collected: number;
    payIn: number;
    payOut: number;
    refunds: number;
    expected: number;
  };
}

export interface MovementInput {
  workspaceId: string;
  type: Exclude<CashTransactionType, 'sale'>;
  amount: number;
  method?: Tender;
  source?: CashTransaction['source'];
  reason?: string;
  referenceId?: string;
  userId?: string;
}

/**
 * The one place that knows how much money should be in the drawer. The shift window,
 * the home screen and the end-of-day report all read `summarize`, so they always agree.
 */
/** Per return, the part of the money that went back for gift cards rather than goods. */
export async function giftCardRefunds(returnIds: string[]): Promise<Map<string, number>> {
  const lines = returnIds.length ? await db.return_items.where('return_id').anyOf(returnIds).toArray() : [];
  const sold = await db.sale_items.bulkGet(lines.map((line) => line.original_sale_item_id));
  const back = new Map<string, number>();
  lines.forEach((line, i) => {
    if (sold[i]?.gift_card_number) back.set(line.return_id, roundMoney((back.get(line.return_id) ?? 0) + line.subtotal));
  });
  return back;
}

/**
 * VAT on layaway money is owed when the money arrives, not when the goods leave. Each
 * payment carries its share of the order's VAT; a cancelled order gives it all back.
 */
async function layawayVat(workspaceId: string, from: string, to: string): Promise<number> {
  const orders = await db.layaway_orders.where('workspace_id').equals(workspaceId).filter((o) => !o._deleted).toArray();
  const byId = new Map(orders.map((o) => [o.id, o]));
  const payments = await db.layaway_payments.filter((p) => byId.has(p.layaway_id)).toArray();
  payments.sort((a, b) => a.payment_date.localeCompare(b.payment_date));
  const paid = new Map<string, number>();
  const amounts: number[] = [];
  for (const payment of payments) {
    const order = byId.get(payment.layaway_id)!;
    const vatUpTo = (money: number) => (order.total > 0 ? roundMoney((order.tax * money) / order.total) : 0);
    const before = paid.get(order.id) ?? 0;
    const after = roundMoney(before + payment.amount);
    paid.set(order.id, after);
    if (payment.payment_date >= from && payment.payment_date <= to) amounts.push(roundMoney(vatUpTo(after) - vatUpTo(before)));
  }
  for (const order of orders) {
    const at = order.cancelled_at;
    if (order.status === 'cancelled' && at && at >= from && at <= to && order.total > 0) {
      amounts.push(-roundMoney((order.tax * (paid.get(order.id) ?? 0)) / order.total));
    }
  }
  return sumMoney(amounts);
}

export const DrawerService = {
  /** Add these to an outer transaction that calls recordMovement */
  get tables() {
    return [db.shifts, db.cash_transactions, db.sales, db.returns, db.workspace_settings, db.return_items, db.sale_items, db.layaway_orders, db.layaway_payments];
  },

  getOpenShift(workspaceId: string): Promise<LocalShift | undefined> {
    return db.shifts.where('workspace_id').equals(workspaceId).filter((s) => s.status === 'open').first();
  },

  async openShift(data: { workspaceId: string; userId?: string; locationId?: string; startCash: number }): Promise<LocalShift> {
    if (!Number.isFinite(data.startCash) || data.startCash < 0) throw new Error('INVALID_AMOUNT');
    return db.transaction('rw', db.shifts, async () => {
      if (await this.getOpenShift(data.workspaceId)) throw new Error('SHIFT_ALREADY_OPEN');
      const shift: LocalShift = {
        id: crypto.randomUUID(),
        workspace_id: data.workspaceId,
        location_id: data.locationId,
        user_id: data.userId,
        start_time: new Date().toISOString(),
        start_cash: roundMoney(data.startCash),
        status: 'open',
        _synced: false,
        _dirty: true,
      };
      await db.shifts.add(shift);
      return shift;
    });
  },

  /**
   * Books money that moves outside of a sale: pay-in, pay-out, refund, layaway and debt
   * payments. The amount is positive; the type gives the direction. Throws NOT_ENOUGH_CASH
   * when a manual pay-out is larger than what the open shift holds.
   */
  async recordMovement(data: MovementInput): Promise<CashTransaction> {
    const amount = roundMoney(data.amount);
    if (!(amount > 0)) throw new Error('INVALID_AMOUNT');
    const shift = await this.getOpenShift(data.workspaceId);
    if (data.type === 'pay_out' && (data.source ?? 'manual') === 'manual' && shift) {
      const { cash } = await this.summarizeShift(shift);
      if (amount > cash.expected) throw new Error('NOT_ENOUGH_CASH');
    }
    const movement: CashTransaction = {
      id: crypto.randomUUID(),
      shift_id: shift?.id ?? '',
      workspace_id: data.workspaceId,
      type: data.type,
      amount,
      method: data.method ?? 'cash',
      source: data.source ?? 'manual',
      reason: data.reason,
      reference_id: data.referenceId,
      user_id: data.userId,
      created_at: new Date().toISOString(),
    };
    await db.cash_transactions.add({ ...movement, _synced: false });
    return movement;
  },

  /** Totals for a period. `openingCash` is the float; pass the shift's start_cash. */
  async summarize(data: { workspaceId: string; from: string; to?: string; openingCash?: number }): Promise<PeriodSummary> {
    const to = data.to ?? '\uffff';
    const inPeriod = (row: { workspace_id?: string }) => (row.workspace_id ?? data.workspaceId) === data.workspaceId;
    const sales = await db.sales.where('created_at').between(data.from, to, true, true)
      .filter((s) => inPeriod(s) && s.status !== 'void').toArray();
    const moves = await db.cash_transactions.where('created_at').between(data.from, to, true, true).filter(inPeriod).toArray();
    const allReturns = await db.returns.where('created_at').between(data.from, to, true, true)
      .filter(inPeriod).toArray();
    const returns = allReturns.filter((r) => !r._deleted && r.status === 'completed');
    // The money row of a deleted return must not count either
    const gone = new Set(allReturns.filter((r) => r._deleted).map((r) => r.id));
    const settings = await db.workspace_settings.where('workspace_id').equals(data.workspaceId).first();
    const rate = settings?.default_tax_rate ?? 20;
    const items = sales.flatMap((s) => s.items ?? []);
    const payments = sales.flatMap(salePayments);

    const byMethod: PeriodSummary['byMethod'] = {};
    for (const p of payments) byMethod[p.method] = roundMoney((byMethod[p.method] ?? 0) + p.amount);

    const total = (type: CashTransactionType, source?: CashTransaction['source'], cashOnly = true) =>
      sumMoney(moves.filter((m) => m.type === type && (!source || (m.source ?? 'manual') === source) && (!cashOnly || (m.method ?? 'cash') === 'cash')).map((m) => m.amount));

    const charged = sumMoney(sales.map((s) => s.total_amount));
    const giftCardsSold = sumMoney(items.filter((i) => i.gift_card_number).map((i) => i.price_snapshot * i.quantity));
    const discounts = sumMoney(items.map((i) => i.discount ?? 0));
    // Money given back for an unused gift card is not a refund of sales: the card never counted as one
    const giftBack = await giftCardRefunds(returns.map((r) => r.id));
    const refunds = roundMoney(total('refund', 'return', false)
      - sumMoney(moves.filter((m) => m.type === 'refund' && m.source === 'return' && gone.has(m.reference_id ?? '')).map((m) => m.amount))
      - sumMoney([...giftBack.values()]));
    const opening = roundMoney(data.openingCash ?? 0);
    const cash = {
      opening,
      sales: byMethod.cash ?? 0,
      collected: roundMoney(total('pay_in', 'layaway') + total('pay_in', 'debt')),
      payIn: total('pay_in', 'manual'),
      payOut: total('pay_out'),
      refunds: total('refund'),
    };

    const tax = roundMoney(sumMoney(sales.map((s) => saleTax(s, rate))) - sumMoney(returns.map((r) => r.tax_amount)));
    const layawayTax = await layawayVat(data.workspaceId, data.from, to);
    const layawayTaxSettled = sumMoney(sales.filter((s) => s.payments?.some((p) => p.method === 'layaway')).map((s) => saleTax(s, rate)));

    return {
      salesCount: sales.length,
      itemsSold: items.reduce((sum, i) => sum + (i.gift_card_number ? 0 : i.quantity), 0),
      gross: roundMoney(charged - giftCardsSold + discounts),
      discounts,
      sales: roundMoney(charged - giftCardsSold),
      giftCardsSold: roundMoney(giftCardsSold - sumMoney([...giftBack.values()])),
      giftCardsReturned: sumMoney([...giftBack.values()]),
      refunds,
      net: roundMoney(charged - giftCardsSold - refunds),
      tax,
      layawayTax,
      layawayTaxSettled,
      taxDue: roundMoney(tax + layawayTax - layawayTaxSettled),
      averageSale: sales.length ? roundMoney(charged / sales.length) : 0,
      byMethod,
      layawayPayments: total('pay_in', 'layaway', false),
      debtPayments: total('pay_in', 'debt', false),
      cash: { ...cash, expected: roundMoney(opening + cash.sales + cash.collected + cash.payIn - cash.payOut - cash.refunds) },
    };
  },

  summarizeShift(shift: LocalShift): Promise<PeriodSummary> {
    return this.summarize({ workspaceId: shift.workspace_id, from: shift.start_time, to: shift.end_time, openingCash: shift.start_cash });
  },

  /** Closes the shift and freezes the expected amount. difference: counted - expected. */
  async closeShift(shiftId: string, data: { countedCash: number; userId?: string; notes?: string }): Promise<{ summary: PeriodSummary; difference: number }> {
    if (!Number.isFinite(data.countedCash) || data.countedCash < 0) throw new Error('INVALID_AMOUNT');
    return db.transaction('rw', this.tables, async () => {
      const shift = await db.shifts.get(shiftId);
      if (!shift || shift.status !== 'open') throw new Error('SHIFT_NOT_OPEN');
      const end = new Date().toISOString();
      const summary = await this.summarizeShift({ ...shift, end_time: end });
      const counted = roundMoney(data.countedCash);
      await db.shifts.update(shiftId, {
        end_time: end,
        end_cash_actual: counted,
        end_cash_expected: summary.cash.expected,
        status: 'closed',
        closed_by: data.userId,
        notes: data.notes,
        _synced: false,
        _dirty: true,
      });
      return { summary, difference: roundMoney(counted - summary.cash.expected) };
    });
  },
};
