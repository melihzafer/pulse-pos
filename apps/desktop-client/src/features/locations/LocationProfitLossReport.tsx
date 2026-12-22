import React, { useState } from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3, Download } from 'lucide-react';
import { toast } from 'sonner';
import { roundMoney, sumMoney, useAuthStore, useSettingsStore, type LocationFigures } from '@pulse/core-logic';
import { Button, DataTable, EmptyState, Page, Panel, SkeletonRows, StatStrip, type Column } from '../../components/ui';
import { getChartColors } from '../../lib/chartColors';
import { formatNumber, formatPercent, money, toDateInput } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { DateRangePicker } from '../analytics/components/DateRangePicker';
import { LoadError, rangeLabel } from '../reports/shared';
import { OneLocationNotice, useLocationFigures } from './report';

// Still in the Excel file and the totals above; a small screen keeps room for the profit
const NARROW_HIDDEN = 'max-xl:hidden';

const margin = (f: { profit: number; netRevenue: number }) => (f.netRevenue > 0 ? (f.profit / f.netRevenue) * 100 : null);
const marginText = (f: { profit: number; netRevenue: number }) => {
  const value = margin(f);
  return value === null ? '–' : formatPercent(value);
};

export const LocationProfitLossReport: React.FC<ScreenProps> = ({ onNavigate }) => {
  const { t } = useTranslation('settings');
  const canManage = useAuthStore((s) => s.hasPermission('locations.manage'));
  const canExport = useAuthStore((s) => s.hasPermission('reports.export'));
  const colors = getChartColors(useSettingsStore((s) => s.theme) === 'dark');
  const { period, setPeriod, range, figures, activeCount, failed, retry } = useLocationFigures();
  const [exporting, setExporting] = useState(false);

  const rows = figures ?? [];
  const sum = (pick: (f: LocationFigures) => number) => sumMoney(rows.map(pick));
  const total = {
    salesCount: rows.reduce((n, f) => n + f.salesCount, 0),
    sales: sum((f) => f.sales),
    refunds: sum((f) => f.refunds),
    tax: sum((f) => f.tax),
    netRevenue: sum((f) => f.netRevenue),
    cost: sum((f) => f.cost),
    profit: sum((f) => f.profit),
  };
  const empty = total.salesCount === 0 && total.refunds === 0;

  const columns: Column<LocationFigures>[] = [
    { key: 'name', header: t('locations.name'), sortValue: (f) => f.location.name, cell: (f) => <span className="whitespace-nowrap font-medium">{f.location.name}</span> },
    { key: 'sales', header: t('report.sales'), align: 'right', sortValue: (f) => f.sales, cell: (f) => money(f.sales) },
    { key: 'refunds', header: t('report.refunds'), align: 'right', className: NARROW_HIDDEN, sortValue: (f) => f.refunds, cell: (f) => money(f.refunds) },
    { key: 'tax', header: t('report.vat'), align: 'right', className: NARROW_HIDDEN, sortValue: (f) => f.tax, cell: (f) => money(f.tax) },
    { key: 'net', header: t('report.netRevenue'), align: 'right', sortValue: (f) => f.netRevenue, cell: (f) => money(f.netRevenue) },
    { key: 'cost', header: t('report.cost'), align: 'right', sortValue: (f) => f.cost, cell: (f) => money(f.cost) },
    { key: 'profit', header: t('report.profit'), align: 'right', sortValue: (f) => f.profit, cell: (f) => <span className={f.profit < 0 ? 'text-bad' : undefined}>{money(f.profit)}</span> },
    { key: 'margin', header: t('report.margin'), align: 'right', sortValue: margin, cell: marginText },
  ];

  const exportExcel = async () => {
    if (!canExport) return;
    setExporting(true);
    try {
      const XLSX = await import('xlsx');
      const header = [
        t('locations.name'), t('report.count'), t('report.average'), t('report.sales'), t('report.refunds'), t('report.vat'),
        t('report.netRevenue'), t('report.cost'), t('report.profit'), t('report.margin'),
      ];
      const line = (name: string, f: typeof total) => [
        name, f.salesCount, f.salesCount ? roundMoney(f.sales / f.salesCount) : 0, f.sales, f.refunds, f.tax, f.netRevenue, f.cost, f.profit,
        margin(f) === null ? '' : roundMoney(margin(f) ?? 0),
      ];
      const sheet = XLSX.utils.aoa_to_sheet([
        [t('report.profitTitle')],
        [rangeLabel(range), 'EUR'],
        [],
        header,
        ...rows.map((f) => line(f.location.name, f)),
        line(t('report.total'), total),
      ]);
      sheet['!cols'] = header.map((h, i) => ({ wch: i === 0 ? 28 : Math.max(12, h.length + 2) }));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, t('report.sheet'));
      const file = `location-profit_${toDateInput(range.from)}_${toDateInput(range.to)}.xlsx`;
      XLSX.writeFile(book, file);
      toast.success(t('report.exported', { file }));
    } catch (error) {
      console.error('Export failed:', error);
      toast.error(t('report.exportFailed'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <Page
      title={t('report.profitTitle')}
      actions={canExport && <Button icon={Download} loading={exporting} disabled={empty} onClick={exportExcel}>{t('report.export')}</Button>}
      toolbar={<DateRangePicker value={period} onChange={setPeriod} quick />}
    >
      {failed ? <LoadError onRetry={retry} /> : !figures ? <Panel title={t('report.byLocation')}><SkeletonRows /></Panel> : (
        <>
          {activeCount === 1 && <OneLocationNotice onNavigate={onNavigate} canManage={canManage} />}
          <StatStrip
            stats={[
              { label: t('report.netRevenue'), value: money(total.netRevenue), hint: t('report.afterRefunds') },
              { label: t('report.cost'), value: money(total.cost) },
              { label: t('report.profit'), value: money(total.profit), tone: total.profit < 0 ? 'bad' : 'neutral' },
              { label: t('report.margin'), value: marginText(total), hint: t('report.count') + ': ' + formatNumber(total.salesCount) },
            ]}
          />
          <Panel title={t('report.byLocation')} flush>
            <DataTable
              columns={columns}
              rows={rows}
              rowKey={(f) => f.location.id}
              caption={t('report.byLocation')}
              initialSort={{ key: 'profit', desc: true }}
              empty={<EmptyState title={t('locations.empty')} />}
              footer={rows.length > 1 ? (
                <tr>
                  <td className="h-12 px-4">{t('report.total')}</td>
                  {[total.sales, total.refunds, total.tax, total.netRevenue, total.cost, total.profit].map((v, i) => (
                    <td key={i} className={clsx('whitespace-nowrap px-4 text-right tabular-nums', (i === 1 || i === 2) && NARROW_HIDDEN)}>{money(v)}</td>
                  ))}
                  <td className="px-4 text-right tabular-nums">{marginText(total)}</td>
                </tr>
              ) : undefined}
            />
          </Panel>
          <Panel title={t('report.profitChart')} description={rangeLabel(range)}>
            {empty ? (
              <EmptyState icon={BarChart3} title={t('report.noSales')} hint={t('report.noSalesHint')} />
            ) : (
              <div className="h-64" role="img" aria-label={t('report.profitChart')}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={rows.map((f) => ({ name: f.location.name, netRevenue: f.netRevenue, profit: f.profit }))} margin={{ top: 4, right: 4, left: 16, bottom: 0 }}>
                    <CartesianGrid stroke={colors.gridLine} vertical={false} />
                    <XAxis dataKey="name" stroke={colors.textMuted} fontSize={12} tickLine={false} axisLine={false} />
                    <YAxis stroke={colors.textMuted} fontSize={12} width={72} tickLine={false} axisLine={false} tickFormatter={(v: number) => money(v)} />
                    <Tooltip
                      cursor={{ fill: colors.gridLine }}
                      contentStyle={{ background: colors.background, border: `1px solid ${colors.border}`, borderRadius: 8 }}
                      labelStyle={{ color: colors.text }}
                      formatter={(v: number | undefined, name: string | undefined) => [money(v), name ?? '']}
                    />
                    <Legend iconType="square" wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="netRevenue" name={t('report.netRevenue')} fill={colors.primary} radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
                    <Bar dataKey="profit" name={t('report.profit')} fill={colors.success} radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>
        </>
      )}
    </Page>
  );
};
