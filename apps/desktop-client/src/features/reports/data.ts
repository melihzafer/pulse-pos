import { addDays, addMonths, differenceInCalendarDays, getDay, getHours, startOfDay, startOfMonth } from 'date-fns';
import {
  db, DrawerService, includedTax, roundMoney, sumMoney, salePayments, taxWeight,
  type LocalSale, type PeriodSummary, type Return, type ReturnItem, type SaleItem, type Tender,
} from '@pulse/core-logic';
import { dayCount, type Range } from './period';

export type SaleWithItems = LocalSale & { items: SaleItem[] };

export interface PeriodData {
  /** Sales of the period, voided ones left out */
  sales: SaleWithItems[];
  /** Refunds made in the period, whatever day the sale was */
  returns: Return[];
  returnItems: ReturnItem[];
  /** The sales and lines those refunds belong to */
  originalSales: Map<string, LocalSale>;
  originalItems: Map<string, SaleItem>;
  /** The same figures the drawer and the end-of-day report use */
  summary: PeriodSummary;
}

export const TENDERS: Tender[] = ['cash', 'card', 'food_voucher', 'gift_card', 'store_credit', 'on_account', 'layaway'];

export const saleNumber = (sale: Pick<LocalSale, 'id' | 'receipt_number'>) => sale.receipt_number ?? sale.id.slice(0, 8);
export const lineTotal = (item: SaleItem) => roundMoney(item.price_snapshot * item.quantity - (item.discount ?? 0));
export const isSplit = (sale: LocalSale) => salePayments(sale).length > 1;

export type SaleState = 'completed' | 'partly' | 'refunded' | 'void';
export const saleState = (sale: LocalSale): SaleState =>
  sale.status === 'void' ? 'void' : sale.status === 'refunded' ? 'refunded' : (sale.refunded_amount ?? 0) > 0 ? 'partly' : 'completed';

/** Older sales keep their lines only in sale_items */
export async function withItems(sales: LocalSale[]): Promise<SaleWithItems[]> {
  const missing = sales.filter((s) => !s.items?.length).map((s) => s.id);
  const rows = missing.length ? await db.sale_items.where('sale_id').anyOf(missing).toArray() : [];
  const bySale = new Map<string, SaleItem[]>();
  for (const row of rows) bySale.set(row.sale_id, [...(bySale.get(row.sale_id) ?? []), row]);
  return sales.map((s) => ({ ...s, items: s.items?.length ? s.items : bySale.get(s.id) ?? [] }));
}

export const salesBetween = (workspaceId: string, { from, to }: Range) =>
  db.sales.where('created_at').between(from.toISOString(), to.toISOString(), true, true)
    .filter((s) => (s.workspace_id ?? workspaceId) === workspaceId).toArray();

export const summarize = (workspaceId: string, { from, to }: Range) =>
  DrawerService.summarize({ workspaceId, from: from.toISOString(), to: to.toISOString() });

export async function loadPeriod(workspaceId: string, range: Range): Promise<PeriodData> {
  const sales = await withItems((await salesBetween(workspaceId, range)).filter((s) => s.status !== 'void'));
  const returns = await db.returns.where('created_at').between(range.from.toISOString(), range.to.toISOString(), true, true)
    .filter((r) => !r._deleted && r.status === 'completed' && (r.workspace_id ?? workspaceId) === workspaceId).toArray();
  const returnItems = returns.length ? await db.return_items.where('return_id').anyOf(returns.map((r) => r.id)).toArray() : [];
  const originals = await db.sales.bulkGet(returns.map((r) => r.original_sale_id));
  const lines = await db.sale_items.bulkGet(returnItems.map((r) => r.original_sale_item_id));
  return {
    sales,
    returns,
    returnItems,
    originalSales: new Map(originals.flatMap((s) => (s ? [[s.id, s] as const] : []))),
    originalItems: new Map(lines.flatMap((l) => (l ? [[l.id, l] as const] : []))),
    summary: await summarize(workspaceId, range),
  };
}

/** What a sale brought in, without gift cards sold: that money is spent on goods later */
const goodsTotal = (sale: SaleWithItems) =>
  roundMoney(sale.total_amount - sumMoney(sale.items.filter((i) => i.gift_card_number).map(lineTotal)));

/** A refund without the money that went back for gift cards: those never counted as sales */
export const goodsRefund = (data: Pick<PeriodData, 'returnItems' | 'originalItems'>, back: Return) =>
  roundMoney(back.total_refund - sumMoney(data.returnItems
    .filter((i) => i.return_id === back.id && data.originalItems.get(i.original_sale_item_id)?.gift_card_number)
    .map((i) => i.subtotal)));

export interface ProductRow {
  id: string;
  name: string;
  quantity: number;
  /** After discounts and refunds, VAT included */
  revenue: number;
  /** The same without VAT */
  netRevenue: number;
  cost: number;
  profit: number;
  /** Profit as a share of netRevenue. Null when it cannot be known. */
  margin: number | null;
  missingCost: boolean;
}

/** `fallbackRate` is used for old sales that did not store their VAT */
export function productRows(data: PeriodData, fallbackRate: number): ProductRow[] {
  const rows = new Map<string, ProductRow>();
  const row = (id: string, name: string) => {
    let found = rows.get(id);
    if (!found) {
      found = { id, name, quantity: 0, revenue: 0, netRevenue: 0, cost: 0, profit: 0, margin: null, missingCost: false };
      rows.set(id, found);
    }
    return found;
  };

  for (const sale of data.sales) {
    const goods = sale.items.filter((i) => !i.gift_card_number);
    const weight = taxWeight(goods);
    const all = goods.reduce((sum, item) => sum + weight(item, lineTotal(item)), 0);
    for (const item of goods) {
      const net = lineTotal(item);
      const tax = sale.tax_amount === undefined ? includedTax(net, fallbackRate) : all ? (sale.tax_amount * weight(item, net)) / all : 0;
      const target = row(item.product_id, item.product_name_snapshot);
      target.quantity += item.quantity;
      target.revenue += net;
      target.netRevenue += net - tax;
      target.cost += (item.cost_snapshot ?? 0) * item.quantity;
      if (!item.cost_snapshot) target.missingCost = true;
    }
  }
  const refundedSale = new Map(data.returns.map((r) => [r.id, data.originalSales.get(r.original_sale_id)]));
  for (const back of data.returnItems) {
    const item = data.originalItems.get(back.original_sale_item_id);
    if (item?.gift_card_number) continue;
    const target = row(back.product_id, back.product_name);
    target.quantity -= back.quantity_returned;
    target.revenue -= back.subtotal;
    // An old sale without stored VAT saved its refunds with none: remove it as for the sale itself
    const original = refundedSale.get(back.return_id);
    const tax = original && original.tax_amount === undefined ? includedTax(back.subtotal, fallbackRate) : back.tax_amount;
    target.netRevenue -= back.subtotal - tax;
    // Goods that did not go back on the shelf are still paid for
    if (back.restock) target.cost -= (item?.cost_snapshot ?? 0) * back.quantity_returned;
  }

  return [...rows.values()].map((r) => {
    const netRevenue = roundMoney(r.netRevenue);
    const cost = roundMoney(r.cost);
    const profit = roundMoney(netRevenue - cost);
    return { ...r, revenue: roundMoney(r.revenue), netRevenue, cost, profit, margin: r.missingCost || netRevenue <= 0 ? null : (profit / netRevenue) * 100 };
  });
}

export type BucketUnit = 'hour' | 'day' | 'month';
export interface Bucket { start: Date; sales: number; refunds: number; net: number; count: number }

export function buckets(data: PeriodData, range: Range): { unit: BucketUnit; rows: Bucket[] } {
  const days = dayCount(range);
  const unit: BucketUnit = days === 1 ? 'hour' : days <= 62 ? 'day' : 'month';
  const startOf = (value: Date) =>
    unit === 'hour' ? new Date(new Date(value).setMinutes(0, 0, 0)) : unit === 'day' ? startOfDay(value) : startOfMonth(value);
  const rows = new Map<number, Bucket>();
  const bucket = (start: Date) => {
    let found = rows.get(start.getTime());
    if (!found) {
      found = { start, sales: 0, refunds: 0, net: 0, count: 0 };
      rows.set(start.getTime(), found);
    }
    return found;
  };

  if (unit !== 'hour') {
    for (let day = startOf(range.from); day <= range.to; day = unit === 'day' ? addDays(day, 1) : addMonths(day, 1)) bucket(day);
  }
  for (const sale of data.sales) {
    const target = bucket(startOf(new Date(sale.created_at ?? range.from)));
    target.sales += goodsTotal(sale);
    target.count += 1;
  }
  for (const back of data.returns) bucket(startOf(new Date(back.created_at ?? range.from))).refunds += goodsRefund(data, back);

  // Hours: only the stretch of the day in which something happened, without gaps
  if (unit === 'hour' && rows.size) {
    const times = [...rows.keys()];
    for (let at = Math.min(...times); at < Math.max(...times); at += 3_600_000) bucket(new Date(at));
  }
  return {
    unit,
    rows: [...rows.values()].sort((a, b) => a.start.getTime() - b.start.getTime())
      .map((b) => ({ ...b, sales: roundMoney(b.sales), refunds: roundMoney(b.refunds), net: roundMoney(b.sales - b.refunds) })),
  };
}

export interface Heat {
  /** counts[weekday][hour], Monday first */
  counts: number[][];
  hours: number[];
  peak: { weekday: number; hour: number; count: number; weeks: number } | null;
}

export function heat(sales: LocalSale[], range: Range): Heat {
  const counts = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const weekday = (date: Date) => (getDay(date) + 6) % 7;
  for (const sale of sales) {
    const at = new Date(sale.created_at ?? range.from);
    counts[weekday(at)][getHours(at)] += 1;
  }
  const used = Array.from({ length: 24 }, (_, h) => h).filter((h) => counts.some((day) => day[h] > 0));
  const hours = used.length ? Array.from({ length: used[used.length - 1] - used[0] + 1 }, (_, i) => used[0] + i) : [];
  let peak: Heat['peak'] = null;
  counts.forEach((day, d) => day.forEach((count, hour) => {
    if (count > (peak?.count ?? 0)) peak = { weekday: d, hour, count, weeks: 0 };
  }));
  const found = peak as Heat['peak'];
  if (found) {
    const days = differenceInCalendarDays(range.to, range.from) + 1;
    found.weeks = Array.from({ length: days }, (_, i) => addDays(range.from, i)).filter((d) => weekday(d) === found.weekday).length;
  }
  return { counts, hours, peak: found };
}

export interface SellerRow {
  id: string;
  count: number;
  /** After refunds */
  revenue: number;
  average: number;
  itemsPerSale: number;
}

export function sellerRows(data: PeriodData): SellerRow[] {
  const rows = new Map<string, { count: number; gross: number; refunds: number; items: number }>();
  const row = (id: string) => {
    let found = rows.get(id);
    if (!found) {
      found = { count: 0, gross: 0, refunds: 0, items: 0 };
      rows.set(id, found);
    }
    return found;
  };
  for (const sale of data.sales) {
    const target = row(sale.user_id ?? '');
    target.count += 1;
    target.gross += goodsTotal(sale);
    target.items += sale.items.filter((i) => !i.gift_card_number).reduce((sum, i) => sum + i.quantity, 0);
  }
  for (const back of data.returns) row(data.originalSales.get(back.original_sale_id)?.user_id ?? '').refunds += goodsRefund(data, back);
  return [...rows.entries()].map(([id, r]) => ({
    id,
    count: r.count,
    revenue: roundMoney(r.gross - r.refunds),
    average: r.count ? roundMoney(r.gross / r.count) : 0,
    itemsPerSale: r.count ? r.items / r.count : 0,
  }));
}
