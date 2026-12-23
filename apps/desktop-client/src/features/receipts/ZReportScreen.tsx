import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { db, DrawerService, useAuthStore, useSettingsStore } from '@pulse/core-logic';
import {
  Badge, Button, DataTable, EmptyState, IconButton, Input, Page, Panel, Select, SkeletonRows, StatStrip, type Column,
} from '../../components/ui';
import { formatDate, formatNumber, formatTime, money, toDateInput } from '../../lib/format';
import { printPage } from '../../lib/print';
import { useBusiness } from '../../hooks/useBusiness';
import { ShiftModal } from '../pos/ShiftModal';
import {
  bestSellersBetween, cancelledBetween, cashLines, differenceOf, differenceText, differenceTone, loadShiftReport, paymentLines,
  REPORT_CSS, reportHtml, totalLines, usePeopleNames, type BestSeller, type StoredShift,
} from '../dashboard/shiftReport';

/** The local day as the ISO range that stored timestamps are compared with */
const dayRange = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return { from: new Date(y, m - 1, d).toISOString(), to: new Date(new Date(y, m - 1, d + 1).getTime() - 1).toISOString() };
};
const shiftDay = (day: string, by: number) => {
  const [y, m, d] = day.split('-').map(Number);
  return toDateInput(new Date(y, m - 1, d + by));
};

/** Reports written by earlier versions to this computer only. Shown, never changed. */
interface OldReport {
  date: string;
  report_number?: string;
  total_sales?: number;
  expected_cash?: number;
  actual_cash?: number;
}
const readOldReports = (): OldReport[] => {
  try {
    const stored: Record<string, OldReport> = JSON.parse(localStorage.getItem('pulse-z-reports') ?? '{}');
    return Object.values(stored).filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && !Number.isNaN(new Date(`${r.date}T00:00`).getTime())).sort((a, b) => b.date.localeCompare(a.date));
  } catch {
    return [];
  }
};

const Lines: React.FC<{ rows: { key: string; label: string; value: string; strong?: boolean; tone?: string }[] }> = ({ rows }) => (
  <dl className="divide-y divide-line text-sm">
    {rows.map((r) => (
      <div key={r.key} className="flex items-baseline justify-between gap-4 py-2">
        <dt className={r.strong ? 'font-semibold text-ink' : 'text-ink-muted'}>{r.label}</dt>
        <dd className={`text-right tabular-nums ${r.strong ? 'font-semibold' : ''} ${r.tone ?? 'text-ink'}`}>{r.value}</dd>
      </div>
    ))}
  </dl>
);

export const ZReportScreen: React.FC = () => {
  const { t } = useTranslation('cash');
  const business = useBusiness();
  const nameOf = usePeopleNames();
  const { workspaceId, locationId, blindClose, enableShifts, enableDualCurrencyDisplay } = useSettingsStore();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const canView = hasPermission('reports.view');
  const canCloseShift = hasPermission('pos.sell') || hasPermission('pos.open_drawer');

  const today = toDateInput();
  const [day, setDay] = useState(today);
  const [dayText, setDayText] = useState(today);
  const [shiftId, setShiftId] = useState('');
  const [closing, setClosing] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [oldReports] = useState(readOldReports);

  const pickDay = (next: string) => {
    setDayText(next);
    // An empty or half typed date keeps the last full report on screen
    if (/^\d{4}-\d{2}-\d{2}$/.test(next) && next >= '2000-01-01') { setDay(next); setShiftId(''); }
  };

  const openShift = useLiveQuery(async () => (await DrawerService.getOpenShift(workspaceId)) ?? null, [workspaceId]);

  const shifts = useLiveQuery(async () => {
    const { from, to } = dayRange(day);
    const rows: StoredShift[] = await db.shifts.where('workspace_id').equals(workspaceId)
      .filter((s) => s.start_time <= to && (s.end_time ?? '\uffff') >= from).toArray();
    return rows.sort((a, b) => a.start_time.localeCompare(b.start_time));
  }, [day, workspaceId]);
  const shift = shifts?.find((s) => s.id === shiftId);

  const data = useLiveQuery(async () => {
    if (shift) return { key: shift.id, ...(await loadShiftReport(shift)) };
    const { from, to } = dayRange(day);
    return {
      key: day,
      summary: await DrawerService.summarize({ workspaceId, from, to }),
      bestSellers: await bestSellersBetween(workspaceId, from, to),
      cancelled: await cancelledBetween(workspaceId, from, to),
    };
  }, [day, workspaceId, shift?.id, shift?.status]);

  const location = useLiveQuery(async () => {
    const id = shift?.location_id || locationId;
    const row = id ? await db.locations.get(id) : await db.locations.filter((l) => !l._deleted).first();
    return row?.name ?? '';
  }, [shift?.location_id, locationId]);

  if (!canView) {
    return <Page title={t('z.title')}><EmptyState title={t('z.noAccess')} /></Page>;
  }

  // While a blind-close shift runs, anything that would give away the drawer amount stays hidden
  const hidden = Boolean(blindClose && (shift ? shift.status === 'open' : openShift && openShift.start_time <= dayRange(day).to));
  const summary = data?.summary;
  const cancelled = data?.cancelled;
  const counted = shift?.status === 'closed' ? shift.end_cash_actual : undefined;

  // A day with only drawer movements, collected payments or a shift still has a report to print
  const nothingHappened = !shift && summary !== undefined && !shifts?.length && !cancelled?.voidCount
    && [summary.salesCount, summary.refunds, summary.cash.payIn, summary.cash.payOut, summary.layawayPayments, summary.debtPayments, summary.layawayTax, summary.cash.refunds, summary.giftCardsReturned].every((n) => !n);

  const shiftLabel = (s: StoredShift) =>
    `${formatTime(s.start_time)} – ${s.end_time ? formatTime(s.end_time) : t('z.stillOpen')}, ${nameOf(s.user_id)}`;

  const print = async () => {
    if (!summary) return;
    setPrinting(true);
    const result = await printPage({
      title: t('z.title'),
      paper: 'receipt',
      css: REPORT_CSS,
      html: reportHtml(t, {
        shopName: business.business_name ?? '',
        location,
        title: t(shift ? 'print.shiftReport' : 'print.dayReport'),
        period: shift ? `${formatDate(shift.start_time)}, ${shiftLabel(shift)}` : formatDate(dayRange(day).from),
        summary,
        cancelled,
        showMoneyDrawer: !hidden,
        drawer: shift ? { counted, note: shift.notes } : undefined,
        dualCurrency: enableDualCurrencyDisplay,
      }),
    });
    setPrinting(false);
    if (!result.ok && !result.cancelled) toast.error(result.message);
  };

  const shiftColumns: Column<StoredShift>[] = [
    { key: 'time', header: t('z.shift'), cell: (s) => <span className="whitespace-nowrap">{formatTime(s.start_time)} – {s.end_time ? formatTime(s.end_time) : <Badge tone="accent">{t('z.stillOpen')}</Badge>}</span> },
    { key: 'who', header: t('z.openedBy'), cell: (s) => nameOf(s.user_id) },
    { key: 'opening', header: t('cash.opening'), align: 'right', cell: (s) => money(s.start_cash) },
    { key: 'expected', header: t('cash.expected'), align: 'right', cell: (s) => (s.status === 'closed' ? money(s.end_cash_expected) : '–') },
    { key: 'counted', header: t('cash.counted'), align: 'right', cell: (s) => (s.status === 'closed' ? money(s.end_cash_actual) : '–') },
    {
      key: 'difference', header: t('cash.difference'), align: 'right', cell: (s) => {
        if (s.status !== 'closed') return '–';
        const difference = differenceOf(s.end_cash_actual ?? 0, s.end_cash_expected ?? 0);
        return <span className={differenceTone(difference)}>{differenceText(t, difference)}</span>;
      },
    },
  ];

  const sellerColumns: Column<BestSeller>[] = [
    { key: 'name', header: t('z.product'), cell: (r) => r.name },
    { key: 'quantity', header: t('z.quantity'), align: 'right', cell: (r) => formatNumber(r.quantity, 3) },
    { key: 'revenue', header: t('z.revenue'), align: 'right', cell: (r) => money(r.revenue) },
  ];

  const oldColumns: Column<OldReport>[] = [
    { key: 'date', header: t('z.date'), cell: (r) => formatDate(dayRange(r.date).from) },
    { key: 'number', header: t('z.number'), cell: (r) => r.report_number ?? '–' },
    { key: 'sales', header: t('totals.sales'), align: 'right', cell: (r) => money(r.total_sales) },
    { key: 'expected', header: t('cash.expected'), align: 'right', cell: (r) => money(r.expected_cash) },
    { key: 'counted', header: t('cash.counted'), align: 'right', cell: (r) => money(r.actual_cash) },
  ];

  const drawerRows = () => {
    if (!summary) return [];
    if (!shift) {
      const flows = cashLines(t, summary.cash, false);
      return [
        ...flows.map((l) => ({ ...l, value: money(l.value) })),
        { key: 'movement', label: t('cash.movement'), value: money(summary.cash.expected - summary.cash.opening), strong: true },
      ];
    }
    const rows: { key: string; label: string; value: string; strong?: boolean; tone?: string }[] = [
      ...cashLines(t, summary.cash).map((l) => ({ ...l, value: money(l.value) })),
      { key: 'expected', label: t('cash.expected'), value: money(summary.cash.expected), strong: true },
      { key: 'counted', label: t('cash.counted'), value: counted === undefined ? t('z.notCounted') : money(counted) },
    ];
    if (counted !== undefined) {
      const difference = differenceOf(counted, summary.cash.expected);
      rows.push({ key: 'difference', label: t('cash.difference'), value: differenceText(t, difference), strong: true, tone: differenceTone(difference) });
    }
    return rows;
  };

  return (
    <Page
      title={t('z.title')}
      actions={
        <>
          <Button icon={Printer} onClick={print} loading={printing} disabled={!summary || nothingHappened}>{t('print.button')}</Button>
          {openShift && canCloseShift && <Button variant="primary" onClick={() => setClosing(true)}>{t('shift.close')}</Button>}
        </>
      }
      toolbar={
        <>
          <div className="flex items-center gap-1">
            <IconButton icon={ChevronLeft} label={t('z.previousDay')} onClick={() => pickDay(shiftDay(day, -1))} />
            <Input type="date" aria-label={t('z.date')} className="!w-44" max={today} value={dayText} onChange={(e) => pickDay(e.target.value)} onBlur={() => setDayText(day)} />
            <IconButton icon={ChevronRight} label={t('z.nextDay')} disabled={day >= today} onClick={() => pickDay(shiftDay(day, 1))} />
          </div>
          {day !== today && <Button variant="ghost" onClick={() => pickDay(today)}>{t('z.today')}</Button>}
          {shifts && shifts.length > 0 && (
            <Select aria-label={t('z.scope')} className="!w-auto min-w-56" value={shift ? shift.id : ''} onChange={(e) => setShiftId(e.target.value)}>
              <option value="">{t('z.wholeDay')}</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{shiftLabel(s)}</option>)}
            </Select>
          )}
        </>
      }
    >
      {!summary ? <SkeletonRows /> : (
        <>
          <StatStrip stats={[
            { label: t('totals.net'), value: money(summary.net) },
            { label: t('stats.count'), value: formatNumber(summary.salesCount), hint: t('stats.items', { value: formatNumber(summary.itemsSold, 3) }) },
            { label: t('stats.average'), value: money(summary.averageSale) },
            { label: t('totals.tax'), value: money(summary.tax) },
          ]} />

          {shift?.status === 'closed' && shift.notes && (
            <p className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink"><span className="text-ink-muted">{t('cash.note')}: </span>{shift.notes}</p>
          )}

          <div className="grid items-start gap-4 lg:grid-cols-3">
            <Panel title={t('z.totals')}><Lines rows={totalLines(t, summary, cancelled)} /></Panel>
            {hidden ? (
              <Panel title={t('z.drawer')} className="lg:col-span-2">
                <p className="text-sm text-ink-muted">{t('z.blind')}</p>
              </Panel>
            ) : (
              <>
                <Panel title={t('z.payments')}><Lines rows={paymentLines(t, summary)} /></Panel>
                <Panel title={t('z.drawer')} description={shift ? undefined : t('z.dayDrawerHint')}><Lines rows={drawerRows()} /></Panel>
              </>
            )}
          </div>

          {!shift && (enableShifts || (shifts?.length ?? 0) > 0) && (
            <Panel title={t('z.shifts')} flush>
              <DataTable
                columns={hidden ? shiftColumns.filter((c) => !['expected', 'difference'].includes(c.key) || shifts?.every((s) => s.status === 'closed')) : shiftColumns}
                rows={shifts ?? []}
                rowKey={(s) => s.id}
                onRowClick={(s) => setShiftId(s.id)}
                loading={!shifts}
                empty={<EmptyState title={t('z.noShifts')} hint={t('z.noShiftsHint')} className="!py-8" />}
              />
            </Panel>
          )}

          <Panel title={t('z.bestSellers')} flush>
            <DataTable columns={sellerColumns} rows={data?.bestSellers ?? []} rowKey={(r) => r.id} empty={<EmptyState title={t('z.nothingSold')} className="!py-8" />} />
          </Panel>

          {oldReports.length > 0 && (
            <Panel title={t('z.older')} description={t('z.olderHint')} flush>
              <DataTable columns={oldColumns} rows={oldReports} rowKey={(r) => r.date} empty={null} pageSize={10} />
            </Panel>
          )}
        </>
      )}
      <ShiftModal isOpen={closing} startWith="close" onClose={() => setClosing(false)} />
    </Page>
  );
};

export default ZReportScreen;
