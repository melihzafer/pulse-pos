import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Receipt, SearchX } from 'lucide-react';
import { db, salePayments, sumMoney, roundMoney, useAuthStore, useSettingsStore } from '@pulse/core-logic';
import { Badge, Button, DataTable, EmptyState, Page, SearchInput, Select, StatStrip, type Column } from '../../components/ui';
import { formatDateTime, formatNumber, formatTime, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { DateRangePicker } from '../analytics/components/DateRangePicker';
import { resolvePeriod, usePeriods } from '../reports/period';
import { isSplit, saleNumber, salesBetween, saleState, TENDERS, withItems, type SaleState, type SaleWithItems } from '../reports/data';
import { LoadError, useLoaded, useStaffNames } from '../reports/shared';
import { itemsSummary, methodLabel, STATE_TONE } from './labels';
import { SaleDialog } from './SaleDialog';

interface Row {
  sale: SaleWithItems;
  customer: string;
  seller: string;
  method: string;
  state: SaleState;
  /** Found by its receipt number although it is outside the period */
  outside: boolean;
}

const STATES: SaleState[] = ['completed', 'partly', 'refunded', 'void'];

export const SalesHistoryScreen: React.FC<Partial<ScreenProps>> = ({ onNavigate, params }) => {
  const { t } = useTranslation(['reports', 'nav']);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  // Without report access a person only sees today's sales, and no totals
  const seesAll = hasPermission('reports.view');
  const period = usePeriods((s) => s.sales);
  const setPeriod = usePeriods((s) => s.setPeriod);
  const [query, setQuery] = useState('');
  const [method, setMethod] = useState('');
  const [state, setState] = useState<SaleState | ''>('');
  const [openId, setOpenId] = useState<string | null>(params?.id ?? null);
  const names = useStaffNames();

  const range = resolvePeriod(seesAll ? period : { ...period, key: 'today' });
  // Whoever sees reports or may refund can find an older receipt by its number
  const exact = (seesAll || hasPermission('pos.refund')) && /^\d{1,8}$/.test(query.trim()) ? query.trim().padStart(6, '0') : '';

  const { data, failed, retry } = useLoaded(async () => {
    const found = await salesBetween(workspaceId, range);
    if (exact && !found.some((s) => s.receipt_number === exact)) {
      found.push(...(await db.sales.filter((s) => s.receipt_number === exact && (s.workspace_id ?? workspaceId) === workspaceId).toArray()));
    }
    const sales = await withItems(found);
    const customers = await db.customers.bulkGet([...new Set(sales.flatMap((s) => (s.customer_id ? [s.customer_id] : [])))]);
    return { sales, customers: new Map(customers.flatMap((c) => (c ? [[c.id, c.name] as const] : []))) };
  }, [workspaceId, range.from.getTime(), range.to.getTime(), exact]);

  const from = range.from.toISOString();
  const to = range.to.toISOString();
  const all = useMemo<Row[]>(() => (data?.sales ?? []).map((sale) => ({
    sale,
    outside: (sale.created_at ?? '') < from || (sale.created_at ?? '') > to,
    customer: sale.customer_id ? data?.customers.get(sale.customer_id) ?? '' : '',
    seller: names.get(sale.user_id ?? '') ?? '',
    method: methodLabel(sale, t),
    state: saleState(sale),
  })), [data, names, t, from, to]);

  const needle = query.trim().toLocaleLowerCase();
  const rows = all.filter(({ sale, customer, state: rowState }) => {
    if (needle && ![saleNumber(sale), customer, ...sale.items.map((i) => i.product_name_snapshot)].some((text) => text.toLocaleLowerCase().includes(needle))) return false;
    if (method && !(method === 'split' ? isSplit(sale) : salePayments(sale).some((p) => p.method === method))) return false;
    return !state || rowState === state;
  });

  const kept = rows.filter((r) => r.state !== 'void' && !r.outside);
  const total = sumMoney(kept.map((r) => r.sale.total_amount));
  const refunded = sumMoney(kept.map((r) => r.sale.refunded_amount ?? 0));
  const filtered = Boolean(needle || method || state);
  const clear = () => { setQuery(''); setMethod(''); setState(''); };
  const oneDay = !seesAll || period.key === 'today' || period.key === 'yesterday';

  const columns: Column<Row>[] = [
    { key: 'number', header: t('sales.number'), cell: (r) => <span className="font-mono">{saleNumber(r.sale)}</span>, sortValue: (r) => saleNumber(r.sale) },
    {
      key: 'time', header: t('sales.time'), sortValue: (r) => r.sale.created_at, className: 'whitespace-nowrap',
      cell: (r) => (oneDay && !r.outside ? formatTime(r.sale.created_at) : formatDateTime(r.sale.created_at)),
    },
    { key: 'customer', header: t('sales.customer'), className: 'hidden xl:table-cell', sortValue: (r) => r.customer || null, cell: (r) => <div className="max-w-40 truncate" title={r.customer}>{r.customer || <span className="text-ink-faint">–</span>}</div> },
    {
      key: 'items', header: t('sales.items'), className: 'w-full max-w-0',
      cell: (r) => (
        <>
          <div className="truncate" title={itemsSummary(r.sale.items)}>{itemsSummary(r.sale.items)}</div>
          {/* Narrow windows have no customer column */}
          {r.customer && <div className="truncate text-ink-faint xl:hidden">{r.customer}</div>}
        </>
      ),
    },
    { key: 'seller', header: t('sales.seller'), className: 'hidden whitespace-nowrap xl:table-cell', sortValue: (r) => r.seller || null, cell: (r) => r.seller || <span className="text-ink-faint">–</span> },
    { key: 'payment', header: t('sales.payment'), className: 'whitespace-nowrap', sortValue: (r) => r.method, cell: (r) => r.method },
    { key: 'amount', header: t('sales.amount'), align: 'right', sortValue: (r) => r.sale.total_amount, cell: (r) => money(r.sale.total_amount) },
    {
      key: 'status', header: t('sales.status'), className: 'whitespace-nowrap', sortValue: (r) => STATES.indexOf(r.state),
      cell: (r) => (r.state === 'completed'
        ? <span className="text-ink-muted">{t('state.completed')}</span>
        : (
          <Badge tone={STATE_TONE[r.state]}>
            {r.state === 'partly' ? t('sales.refundedAmount', { amount: money(r.sale.refunded_amount) }) : t(`state.${r.state}`)}
          </Badge>
        )),
    },
  ];

  const empty = filtered
    ? <EmptyState icon={SearchX} title={t('sales.noMatch')} hint={t('sales.noMatchHint')} action={<Button onClick={clear}>{t('sales.clearFilters')}</Button>} />
    : (
      <EmptyState
        icon={Receipt}
        title={seesAll ? t('sales.empty') : t('sales.emptyToday')}
        hint={t('sales.emptyHint')}
        action={onNavigate && hasPermission('pos.sell') ? <Button variant="primary" onClick={() => onNavigate('pos')}>{t('sales.openRegister')}</Button> : undefined}
      />
    );

  return (
    <Page
      title={t('screen.sales', { ns: 'nav' })}
      subtitle={seesAll ? undefined : t('sales.todayOnly')}
      toolbar={
        <>
          <SearchInput autoFocus value={query} onChange={setQuery} placeholder={t('sales.search')} className="w-72" />
          {seesAll && <DateRangePicker quick value={period} onChange={(next) => setPeriod('sales', next)} />}
          <Select aria-label={t('sales.payment')} className="!w-auto" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="">{t('sales.allMethods')}</option>
            {TENDERS.map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}
            <option value="split">{t('method.split')}</option>
          </Select>
          <Select aria-label={t('sales.status')} className="!w-auto" value={state} onChange={(e) => setState(e.target.value as SaleState | '')}>
            <option value="">{t('sales.allStates')}</option>
            {STATES.map((s) => <option key={s} value={s}>{t(`state.${s}`)}</option>)}
          </Select>
        </>
      }
    >
      {failed ? <LoadError onRetry={retry} /> : (
        <>
          {seesAll && data && (
            <StatStrip
              stats={[
                { label: t('sales.count'), value: formatNumber(kept.length) },
                { label: t('sales.total'), value: money(total) },
                { label: t('sales.refunded'), value: money(refunded) },
                { label: t('sales.net'), value: money(roundMoney(total - refunded)) },
              ]}
            />
          )}
          {seesAll && rows.some((r) => r.outside) && <p className="text-sm text-ink-muted">{t('sales.outside')}</p>}
          <div className="rounded-xl border border-line bg-surface">
            <DataTable
              key={`${range.from.getTime()}-${needle}-${method}-${state}`}
              columns={columns}
              rows={rows}
              rowKey={(r) => r.sale.id}
              onRowClick={(r) => setOpenId(r.sale.id)}
              loading={!data}
              empty={empty}
              initialSort={{ key: 'time', desc: true }}
              caption={t('screen.sales', { ns: 'nav' })}
            />
          </div>
        </>
      )}
      {openId && <SaleDialog saleId={openId} onClose={() => setOpenId(null)} />}
    </Page>
  );
};
