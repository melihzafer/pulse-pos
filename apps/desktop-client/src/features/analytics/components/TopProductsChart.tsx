import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, DataTable, Panel, Segmented, type Column } from '../../../components/ui';
import { formatNumber, formatPercent, money } from '../../../lib/format';
import type { ProductRow } from '../../reports/data';
import { useChartStyle } from './RevenueTrendsChart';

type View = 'revenue' | 'quantity' | 'profit';
const VIEWS: View[] = ['revenue', 'quantity', 'profit'];
/** Below this share of profit a product is marked */
export const LOW_MARGIN = 15;

export const TopProductsChart: React.FC<{ rows: ProductRow[] }> = ({ rows }) => {
  const { t } = useTranslation('reports');
  const { colors, tick, tooltip } = useChartStyle();
  const [view, setView] = useState<View>('revenue');
  const value = (row: ProductRow) => row[view];
  const text = (n: number) => (view === 'quantity' ? t('products.units', { count: n, value: formatNumber(n, 3) }) : money(n));
  // Without a cost price the whole amount would rank as profit
  const ranked = view === 'profit' ? rows.filter((r) => !r.missingCost) : rows;
  const top = [...ranked].sort((a, b) => value(b) - value(a)).slice(0, 10).map((r) => ({ name: r.name, value: value(r) }));

  const columns: Column<ProductRow>[] = [
    { key: 'name', header: t('products.product'), cell: (r) => r.name, sortValue: (r) => r.name },
    { key: 'quantity', header: t('products.quantity'), align: 'right', cell: (r) => formatNumber(r.quantity, 3), sortValue: (r) => r.quantity },
    { key: 'revenue', header: t('products.revenue'), align: 'right', cell: (r) => money(r.revenue), sortValue: (r) => r.revenue },
    { key: 'cost', header: t('products.cost'), align: 'right', cell: (r) => (r.missingCost ? '–' : money(r.cost)), sortValue: (r) => r.cost },
    { key: 'profit', header: t('products.profit'), align: 'right', cell: (r) => (r.missingCost ? '–' : money(r.profit)), sortValue: (r) => (r.missingCost ? null : r.profit) },
    {
      key: 'margin', header: t('products.margin'), align: 'right', sortValue: (r) => r.margin,
      cell: (r) => {
        if (r.margin === null) return <span className="text-ink-faint">{r.missingCost ? t('products.noCost') : '–'}</span>;
        return r.margin < LOW_MARGIN ? <Badge tone="warn">{t('products.low', { value: formatPercent(r.margin) })}</Badge> : formatPercent(r.margin);
      },
    },
  ];

  return (
    <>
      <Panel
        title={t(`products.top.${view}`)}
        actions={<Segmented label={t('products.rankBy')} value={view} onChange={setView} options={VIEWS.map((v) => ({ value: v, label: t(`products.by.${v}`) }))} />}
      >
        {top.length === 0 ? <p className="text-sm text-ink-muted">{t('products.noProfit')}</p> : (
        <div style={{ height: top.length * 32 + 40 }} aria-hidden>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={top} layout="vertical">
              <CartesianGrid horizontal={false} stroke={colors.gridLine} />
              <XAxis type="number" tick={tick} tickLine={false} axisLine={false} tickFormatter={(n: number) => (view === 'quantity' ? formatNumber(n) : money(n))} />
              <YAxis type="category" dataKey="name" width={180} tick={tick} tickLine={false} axisLine={{ stroke: colors.border }} />
              <Tooltip {...tooltip} cursor={{ fill: colors.gridLine }} formatter={(n: number | undefined) => [text(n ?? 0), t(`products.by.${view}`)]} />
              <Bar dataKey="value" fill={colors.primary} radius={[0, 4, 4, 0]} barSize={18} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        )}
      </Panel>
      <Panel title={t('products.all')} description={t('products.allHint')} flush>
        <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} empty={null} initialSort={{ key: 'revenue', desc: true }} pageSize={25} caption={t('products.all')} />
      </Panel>
    </>
  );
};
