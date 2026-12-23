import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { TFunction } from 'i18next';
import {
  db, DrawerService, eurToBgn, logActivity, roundMoney, signedInPerson, sumMoney,
  type LocalSale, type LocalShift, type PeriodSummary, type Tender,
} from '@pulse/core-logic';
import { formatDateTime, formatNumber, money } from '../../lib/format';
import { escapeHtml } from '../../lib/print';

export interface BestSeller {
  id: string;
  name: string;
  quantity: number;
  revenue: number;
}

/** What a closed shift looked like at the moment it was counted. Later voids or edits do not change it. */
export interface ShiftSnapshot {
  summary: PeriodSummary;
  bestSellers: BestSeller[];
  cancelled?: Cancelled;
}

/** Voided sales are left out of every total and refunds are netted, so both are counted on their own. */
export interface Cancelled {
  voidCount: number;
  voidTotal: number;
  refundCount: number;
}

export async function cancelledBetween(workspaceId: string, from: string, to = '\uffff'): Promise<Cancelled> {
  const mine = (row: { workspace_id?: string }) => (row.workspace_id ?? workspaceId) === workspaceId;
  const voided = await db.sales.where('created_at').between(from, to, true, true)
    .filter((s) => mine(s) && s.status === 'void').toArray();
  const refundCount = await db.returns.where('created_at').between(from, to, true, true)
    .filter((r) => mine(r) && r.status === 'completed').count();
  return { voidCount: voided.length, voidTotal: sumMoney(voided.map((s) => s.total_amount)), refundCount };
}

export type StoredShift = LocalShift & { report?: ShiftSnapshot };

export const TENDERS: Tender[] = ['cash', 'card', 'food_voucher', 'gift_card', 'store_credit', 'on_account', 'layaway'];

export async function bestSellersBetween(workspaceId: string, from: string, to = '\uffff'): Promise<BestSeller[]> {
  const sales: LocalSale[] = await db.sales.where('created_at').between(from, to, true, true)
    .filter((s) => s.workspace_id === workspaceId && s.status !== 'void').toArray();
  const byProduct = new Map<string, BestSeller>();
  for (const item of sales.flatMap((s) => s.items ?? [])) {
    if (item.gift_card_number) continue;
    const row = byProduct.get(item.product_id) ?? { id: item.product_id, name: item.product_name_snapshot, quantity: 0, revenue: 0 };
    row.quantity += item.quantity;
    row.revenue = roundMoney(row.revenue + item.price_snapshot * item.quantity - (item.discount ?? 0));
    byProduct.set(item.product_id, row);
  }
  return [...byProduct.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5);
}

export async function loadShiftReport(shift: StoredShift): Promise<ShiftSnapshot> {
  const cancelled = () => cancelledBetween(shift.workspace_id, shift.start_time, shift.end_time);
  if (shift.status === 'closed' && shift.report) return { ...shift.report, cancelled: shift.report.cancelled ?? await cancelled() };
  const summary = await DrawerService.summarizeShift(shift);
  // Shifts closed before snapshots existed still keep the expected amount that was agreed on
  if (shift.status === 'closed' && shift.end_cash_expected !== undefined) summary.cash.expected = shift.end_cash_expected;
  return {
    summary,
    bestSellers: await bestSellersBetween(shift.workspace_id, shift.start_time, shift.end_time),
    cancelled: await cancelled(),
  };
}

/** Closes through DrawerService and freezes the report in the same transaction. */
export async function closeShift(shiftId: string, countedCash: number, notes: string): Promise<{ shift: StoredShift; report: ShiftSnapshot }> {
  const result = await db.transaction('rw', DrawerService.tables, async () => {
    const { summary } = await DrawerService.closeShift(shiftId, { countedCash, userId: signedInPerson()?.id, notes: notes.trim() || undefined });
    const shift: StoredShift | undefined = await db.shifts.get(shiftId);
    if (!shift) throw new Error('SHIFT_NOT_OPEN');
    const report: ShiftSnapshot = {
      summary,
      bestSellers: await bestSellersBetween(shift.workspace_id, shift.start_time, shift.end_time),
      cancelled: await cancelledBetween(shift.workspace_id, shift.start_time, shift.end_time),
    };
    const frozen: StoredShift = { ...shift, report };
    await db.shifts.put(frozen);
    return { shift: frozen, report };
  });
  const expected = result.report.summary.cash.expected;
  await logActivity('update', 'shift',
    `Shift closed. Counted ${money(countedCash)}, expected ${money(expected)}, difference ${money(roundMoney(countedCash - expected))}`, shiftId);
  return result;
}

/** A shift note can be added after a blind close showed a difference. */
export async function saveShiftNote(shiftId: string, notes: string) {
  await db.shifts.update(shiftId, { notes: notes.trim(), _dirty: true, _synced: false });
  await logActivity('update', 'shift', `Note on shift difference: ${notes.trim()}`, shiftId);
}

export const usePeopleNames = () => {
  const names = useLiveQuery(async () => {
    const [users, cashiers] = await Promise.all([db.users.toArray(), db.cashiers.toArray()]);
    return new Map([...users, ...cashiers].map((p) => [p.id, p.full_name || p.username]));
  }, []);
  return useMemo(() => (id: string | undefined) => (id ? names?.get(id) : undefined) ?? '–', [names]);
};

export const differenceOf = (counted: number, expected: number) => roundMoney(counted - expected);

export const differenceText = (t: TFunction, difference: number) =>
  difference === 0 ? t('diff.none') : t(difference < 0 ? 'diff.short' : 'diff.over', { amount: money(Math.abs(difference)) });

export const differenceTone = (difference: number) => (difference === 0 ? 'text-good' : difference < 0 ? 'text-bad' : 'text-warn');

/** The cash lines of a period, in the order they add up to the expected amount. */
export const cashLines = (t: TFunction, cash: PeriodSummary['cash'], withOpening = true) => [
  ...(withOpening ? [{ key: 'opening', label: t('cash.opening'), value: cash.opening }] : []),
  { key: 'sales', label: t('cash.sales'), value: cash.sales },
  { key: 'collected', label: t('cash.collected'), value: cash.collected },
  { key: 'payIn', label: t('cash.payIn'), value: cash.payIn },
  { key: 'payOut', label: t('cash.payOut'), value: 0 - cash.payOut },
  { key: 'refunds', label: t('cash.refunds'), value: 0 - cash.refunds },
];

export const totalLines = (t: TFunction, s: PeriodSummary, cancelled?: Cancelled) => [
  { key: 'gross', label: t('totals.gross'), value: money(s.gross) },
  { key: 'discounts', label: t('totals.discounts'), value: money(0 - s.discounts) },
  { key: 'sales', label: t('totals.sales'), value: money(s.sales) },
  { key: 'refunds', label: cancelled ? t('totals.refundsCounted', { number: cancelled.refundCount }) : t('totals.refunds'), value: money(0 - s.refunds) },
  { key: 'net', label: t('totals.net'), value: money(s.net), strong: true },
  { key: 'tax', label: t('totals.tax'), value: money(s.tax) },
  ...(s.layawayTax || s.layawayTaxSettled ? [
    { key: 'layawayTax', label: t('totals.layawayTax'), value: money(s.layawayTax) },
    { key: 'layawayTaxSettled', label: t('totals.layawayTaxSettled'), value: money(0 - s.layawayTaxSettled) },
    { key: 'taxDue', label: t('totals.taxDue'), value: money(s.taxDue) },
  ] : []),
  { key: 'giftCards', label: t('totals.giftCards'), value: money(s.giftCardsSold) },
  ...(cancelled ? [{ key: 'voids', label: t('totals.voids', { number: cancelled.voidCount }), value: money(cancelled.voidTotal) }] : []),
];

export const paymentLines = (t: TFunction, s: PeriodSummary) => [
  ...TENDERS.filter((m) => m === 'cash' || m === 'card' || s.byMethod[m]).map((m) => ({ key: m as string, label: t(`tender.${m}`), value: money(s.byMethod[m] ?? 0) })),
  { key: 'layawayPayments', label: t('totals.layawayPayments'), value: money(s.layawayPayments) },
  { key: 'debt', label: t('totals.debtPayments'), value: money(s.debtPayments) },
];

export interface PrintedReport {
  shopName: string;
  location?: string;
  title: string;
  period: string;
  summary: PeriodSummary;
  cancelled?: Cancelled;
  /** Left out while a blind-close shift is still open */
  showMoneyDrawer: boolean;
  /** Set for one shift: a day has no single count */
  drawer?: { counted?: number; note?: string };
  dualCurrency: boolean;
}

export function reportHtml(t: TFunction, r: PrintedReport): string {
  const row = (label: string, value: string, strong = false) =>
    `<tr${strong ? ' class="strong"' : ''}><td>${escapeHtml(label)}</td><td class="num">${escapeHtml(value)}</td></tr>`;
  const table = (heading: string, rows: string[]) => `<h2>${escapeHtml(heading)}</h2><table>${rows.join('')}</table>`;
  const { summary: s, drawer } = r;

  const totals = [
    row(t('stats.count'), formatNumber(s.salesCount)),
    ...totalLines(t, s, r.cancelled).map((l) => row(l.label, l.value, l.strong)),
  ];
  if (r.dualCurrency) totals.push(row(t('print.netInBgn'), `${eurToBgn(s.net).toFixed(2)} BGN`));

  let html = `<h1>${escapeHtml(r.shopName)}</h1>`
    + (r.location ? `<p>${escapeHtml(r.location)}</p>` : '')
    + `<p><b>${escapeHtml(r.title)}</b><br>${escapeHtml(r.period)}<br>${escapeHtml(t('print.printedAt', { time: formatDateTime(new Date()) }))}</p>`
    + table(t('z.totals'), totals);

  if (r.showMoneyDrawer) {
    html += table(t('z.payments'), paymentLines(t, s).map((l) => row(l.label, l.value)));
    const cash = cashLines(t, s.cash, Boolean(drawer)).map((l) => row(l.label, money(l.value)));
    if (drawer) {
      cash.push(row(t('cash.expected'), money(s.cash.expected), true));
      if (drawer.counted !== undefined) {
        cash.push(row(t('cash.counted'), money(drawer.counted)));
        cash.push(row(t('cash.difference'), differenceText(t, differenceOf(drawer.counted, s.cash.expected)), true));
      }
    } else {
      cash.push(row(t('cash.movement'), money(sumMoney(cashLines(t, s.cash, false).map((l) => l.value))), true));
    }
    html += table(t('z.drawer'), cash);
    if (drawer?.note) html += `<p>${escapeHtml(t('cash.note'))}: ${escapeHtml(drawer.note)}</p>`;
  }
  return html;
}

export const REPORT_CSS = 'h1{font-size:16px;margin:0}h2{font-size:13px;margin:12px 0 4px;border-bottom:1px solid #000}p{margin:4px 0}table{width:100%;border-collapse:collapse}td{padding:1px 0;vertical-align:top}.num{text-align:right;white-space:nowrap;padding-left:8px}.strong td{font-weight:700}';
