import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useSettingsStore, type PeriodSummary } from '@pulse/core-logic';
import { Panel, Segmented } from '../../../components/ui';
import { getChartColors } from '../../../lib/chartColors';
import { formatNumber, formatPercent, locale, money } from '../../../lib/format';
import { buckets, TENDERS, type BucketUnit, type PeriodData } from '../../reports/data';
import type { Range } from '../../reports/period';

type View = 'bar' | 'line' | 'table';

const AXIS: Record<BucketUnit, Intl.DateTimeFormatOptions> = {
  hour: { hour: '2-digit', minute: '2-digit', hour12: false },
  day: { day: 'numeric', month: 'short' },
  month: { month: 'short', year: '2-digit' },
};

/** Shared by the charts of this screen, so they look alike in both themes */
export function useChartStyle() {
  const colors = getChartColors(useSettingsStore((s) => s.theme) === 'dark');
  return {
    colors,
    tick: { fill: colors.textMuted, fontSize: 12 },
    tooltip: {
      contentStyle: { backgroundColor: colors.background, border: `1px solid ${colors.border}`, borderRadius: 8, fontSize: 13 },
      labelStyle: { color: colors.text, fontWeight: 600 },
      itemStyle: { color: colors.text },
    },
  };
}

export const RevenueTrendsChart: React.FC<{ data: PeriodData; range: Range }> = ({ data, range }) => {
  const { t } = useTranslation('reports');
  const { colors, tick, tooltip } = useChartStyle();
  const [view, setView] = useState<View>('bar');
  const { unit, rows } = buckets(data, range);
  const format = new Intl.DateTimeFormat(locale(), AXIS[unit]);
  const points = rows.map((r) => ({ ...r, label: format.format(r.start) }));

  const axes = (
    <>
      <CartesianGrid vertical={false} stroke={colors.gridLine} />
      <XAxis dataKey="label" tick={tick} tickLine={false} axisLine={{ stroke: colors.border }} minTickGap={16} />
      <YAxis tick={tick} tickLine={false} axisLine={false} width={96} tickFormatter={(value: number) => money(value)} />
      <Tooltip {...tooltip} cursor={{ fill: colors.gridLine, stroke: colors.border }} formatter={(value: number | undefined) => [money(value), t('analytics.netSales')]} />
    </>
  );

  return (
    <Panel
      title={t(`trend.title.${unit}`)}
      description={t('trend.description')}
      flush={view === 'table'}
      actions={<Segmented label={t('trend.view')} value={view} onChange={setView} options={(['bar', 'line', 'table'] as const).map((value) => ({ value, label: t(`trend.${value}`) }))} />}
    >
      {view === 'table' ? (
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t(`trend.title.${unit}`)}</caption>
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-line text-ink-muted">
                <th scope="col" className="px-4 py-2 text-left font-medium">{t(`trend.column.${unit}`)}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t('analytics.transactions')}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t('trend.sales')}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t('analytics.refunds')}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t('analytics.netSales')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {points.map((p) => (
                <tr key={p.start.getTime()}>
                  <th scope="row" className="px-4 py-2 text-left font-normal">{p.label}</th>
                  <td className="px-4 py-2 text-right">{formatNumber(p.count)}</td>
                  <td className="px-4 py-2 text-right">{money(p.sales)}</td>
                  <td className="px-4 py-2 text-right">{money(p.refunds)}</td>
                  <td className="px-4 py-2 text-right">{money(p.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-64" role="img" aria-label={t('trend.summary', { total: money(data.summary.net) })}>
          <ResponsiveContainer width="100%" height="100%">
            {view === 'line' ? (
              <LineChart data={points}>
                {axes}
                <Line dataKey="net" stroke={colors.primary} strokeWidth={2} dot={points.length <= 31} isAnimationActive={false} />
              </LineChart>
            ) : (
              <BarChart data={points}>
                {axes}
                <Bar dataKey="net" fill={colors.primary} radius={[4, 4, 0, 0]} maxBarSize={48} isAnimationActive={false} />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
};

/** How sales were paid, before refunds */
export const PaymentMethods: React.FC<{ summary: PeriodSummary; className?: string }> = ({ summary, className }) => {
  const { t } = useTranslation('reports');
  const rows = TENDERS.flatMap((method) => (summary.byMethod[method] ? [{ method, amount: summary.byMethod[method] ?? 0 }] : []))
    .sort((a, b) => b.amount - a.amount);
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  return (
    <Panel title={t('payments.title')} description={summary.giftCardsSold + summary.giftCardsReturned > 0 ? t('payments.withGiftCards', { amount: money(summary.giftCardsSold + summary.giftCardsReturned) }) : t('payments.description')} className={className}>
      {rows.length === 0 ? <p className="text-sm text-ink-muted">{t('analytics.empty')}</p> : (
        <table className="w-full text-sm">
          <caption className="sr-only">{t('payments.title')}</caption>
          <tbody>
            {rows.map((r) => (
              <tr key={r.method}>
                <th scope="row" className="whitespace-nowrap py-2 pr-3 text-left font-normal text-ink">{t(`method.${r.method}`)}</th>
                <td className="w-full py-2">
                  <div className="h-2 rounded-full bg-surface-sunken" aria-hidden>
                    <div className="h-2 rounded-full bg-accent" style={{ width: `${(r.amount / total) * 100}%` }} />
                  </div>
                </td>
                <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums text-ink-muted">{formatPercent((r.amount / total) * 100, 0)}</td>
                <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums text-ink">{money(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
};
