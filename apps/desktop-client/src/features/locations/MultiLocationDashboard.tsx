import React from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3 } from 'lucide-react';
import { StockTransferService, roundMoney, sumMoney, useAuthStore, useSettingsStore, type LocationFigures } from '@pulse/core-logic';
import { DataTable, EmptyState, Page, Panel, SkeletonRows, StatStrip, type Column } from '../../components/ui';
import { getChartColors } from '../../lib/chartColors';
import { formatNumber, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { DateRangePicker } from '../analytics/components/DateRangePicker';
import { LoadError, rangeLabel, useLoaded } from '../reports/shared';
import { OneLocationNotice, useLocationFigures } from './report';

type Row = LocationFigures & { units: number; value: number };

export const MultiLocationDashboard: React.FC<ScreenProps> = ({ onNavigate }) => {
  const { t } = useTranslation('settings');
  const canManage = useAuthStore((s) => s.hasPermission('locations.manage'));
  const colors = getChartColors(useSettingsStore((s) => s.theme) === 'dark');
  const { period, setPeriod, range, figures, activeCount, failed, retry, workspaceId } = useLocationFigures();
  const ids = figures?.map((f) => f.location.id).join() ?? '';

  // What each location holds now, valued at cost
  const { data: stock } = useLoaded(async () => new Map(await Promise.all((ids ? ids.split(',') : []).map(async (id) => {
    const lines = (await StockTransferService.getStock(workspaceId, id)).filter((l) => l.quantity > 0);
    return [id, {
      units: lines.reduce((sum, l) => sum + l.quantity, 0),
      value: sumMoney(lines.map((l) => l.quantity * l.costPrice)),
    }] as const;
  }))), [workspaceId, ids]);

  const rows: Row[] = (figures ?? []).map((f) => ({ ...f, units: 0, value: 0, ...stock?.get(f.location.id) }));
  const count = rows.reduce((sum, r) => sum + r.salesCount, 0);
  const sales = sumMoney(rows.map((r) => r.sales));
  const refunds = sumMoney(rows.map((r) => r.refunds));
  const units = rows.reduce((sum, r) => sum + r.units, 0);
  const value = sumMoney(rows.map((r) => r.value));
  const average = (r: { sales: number; salesCount: number }) => (r.salesCount ? roundMoney(r.sales / r.salesCount) : 0);

  const columns: Column<Row>[] = [
    { key: 'name', header: t('locations.name'), sortValue: (r) => r.location.name, cell: (r) => <span className="whitespace-nowrap font-medium">{r.location.name}</span> },
    { key: 'sales', header: t('report.sales'), align: 'right', sortValue: (r) => r.sales, cell: (r) => money(r.sales) },
    { key: 'count', header: t('report.count'), align: 'right', sortValue: (r) => r.salesCount, cell: (r) => formatNumber(r.salesCount) },
    { key: 'average', header: t('report.average'), align: 'right', className: 'max-xl:hidden', sortValue: average, cell: (r) => money(average(r)) },
    { key: 'refunds', header: t('report.refunds'), align: 'right', sortValue: (r) => r.refunds, cell: (r) => money(r.refunds) },
    { key: 'units', header: t('report.units'), align: 'right', className: 'max-xl:hidden', sortValue: (r) => r.units, cell: (r) => formatNumber(r.units, 3) },
    { key: 'value', header: t('report.stockValue'), align: 'right', sortValue: (r) => r.value, cell: (r) => money(r.value) },
  ];

  return (
    <Page title={t('report.overviewTitle')} toolbar={<DateRangePicker value={period} onChange={setPeriod} quick />}>
      {failed ? <LoadError onRetry={retry} /> : !figures ? <Panel title={t('report.byLocation')}><SkeletonRows /></Panel> : (
        <>
          {activeCount === 1 && <OneLocationNotice onNavigate={onNavigate} canManage={canManage} />}
          <StatStrip
            stats={[
              { label: t('report.sales'), value: money(sales), hint: t('report.withVat') },
              { label: t('report.count'), value: formatNumber(count) },
              { label: t('report.average'), value: money(average({ sales, salesCount: count })) },
              { label: t('report.refunds'), value: money(refunds) },
              { label: t('report.stockValue'), value: money(value), hint: t('report.unitsNow', { units: formatNumber(units, 3) }) },
            ]}
          />
          <Panel title={t('report.byLocation')} flush>
            <DataTable
              columns={columns}
              rows={rows}
              rowKey={(r) => r.location.id}
              caption={t('report.byLocation')}
              initialSort={{ key: 'sales', desc: true }}
              empty={<EmptyState title={t('locations.empty')} />}
            />
          </Panel>
          <Panel title={t('report.salesChart')} description={rangeLabel(range)}>
            {count === 0 ? (
              <EmptyState icon={BarChart3} title={t('report.noSales')} hint={t('report.noSalesHint')} />
            ) : (
              <div className="h-64" role="img" aria-label={t('report.salesChart')}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={rows.map((r) => ({ name: r.location.name, sales: r.sales }))} margin={{ top: 4, right: 4, left: 16, bottom: 0 }}>
                    <CartesianGrid stroke={colors.gridLine} vertical={false} />
                    <XAxis dataKey="name" stroke={colors.textMuted} fontSize={12} tickLine={false} axisLine={false} />
                    <YAxis stroke={colors.textMuted} fontSize={12} width={72} tickLine={false} axisLine={false} tickFormatter={(v: number) => money(v)} />
                    <Tooltip
                      cursor={{ fill: colors.gridLine }}
                      contentStyle={{ background: colors.background, border: `1px solid ${colors.border}`, borderRadius: 8 }}
                      labelStyle={{ color: colors.text }}
                      formatter={(v: number | undefined) => [money(v), t('report.sales')]}
                    />
                    <Bar dataKey="sales" fill={colors.primary} radius={[4, 4, 0, 0]} maxBarSize={56} isAnimationActive={false} />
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
