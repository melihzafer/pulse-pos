import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3 } from 'lucide-react';
import { roundMoney, useAuthStore, useSettingsStore, type PeriodSummary } from '@pulse/core-logic';
import { EmptyState, Page, Panel, Segmented, SkeletonRows, StatStrip } from '../../components/ui';
import { useBusiness } from '../../hooks/useBusiness';
import { formatNumber, formatPercent, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { loadPeriod, productRows, summarize } from '../reports/data';
import { dayCount, previousRange, resolvePeriod, usePeriods, type Range } from '../reports/period';
import { LoadError, rangeLabel, useLoaded } from '../reports/shared';
import { CashierPerformance } from './components/CashierPerformance';
import { DateRangePicker } from './components/DateRangePicker';
import { LowStockAlerts } from './components/LowStockAlerts';
import { ProfitMarginAnalysis } from './components/ProfitMarginAnalysis';
import { ReportExporter } from './components/ReportExporter';
import { PaymentMethods, RevenueTrendsChart } from './components/RevenueTrendsChart';
import { SalesHeatmap } from './components/SalesHeatmap';
import { TopProductsChart } from './components/TopProductsChart';

type Tab = 'overview' | 'products' | 'performance' | 'inventory';
const TABS: Tab[] = ['overview', 'products', 'performance', 'inventory'];

/** The change against the earlier period, said in words */
const Comparison: React.FC<{ now: PeriodSummary; before: PeriodSummary; range: Range }> = ({ now, before, range }) => {
  const { t } = useTranslation('reports');
  const earlier = previousRange(range);
  const period = rangeLabel(earlier);
  if (before.salesCount === 0 && before.refunds === 0) return <p className="text-sm text-ink-muted">{t('compare.nothing', { period })}</p>;

  const change = (current: number, previous: number, text: (value: number) => string) => {
    const difference = roundMoney(current - previous);
    if (difference === 0) return t('compare.same');
    return t(difference > 0 ? 'compare.up' : 'compare.down', { value: text(Math.abs(difference)) });
  };
  const share = (current: number, previous: number) =>
    previous > 0 && current !== previous ? ` (${formatPercent((Math.abs(current - previous) / previous) * 100, 0)})` : '';

  return (
    <p className="text-sm text-ink-muted">
      {t(range.to > new Date() ? 'compare.intoSameTime' : 'compare.into', {
        period,
        days: dayCount(range),
        net: change(now.net, before.net, money) + share(now.net, before.net),
        sales: change(now.salesCount, before.salesCount, formatNumber),
        average: change(now.averageSale, before.averageSale, money),
      })}
    </p>
  );
};

export const AnalyticsScreen: React.FC<Partial<ScreenProps>> = ({ onNavigate }) => {
  const { t } = useTranslation(['reports', 'nav']);
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const taxRate = useSettingsStore((s) => s.taxRate);
  const business = useBusiness();
  const canExport = useAuthStore((s) => s.hasPermission('reports.export'));
  const period = usePeriods((s) => s.analytics);
  const setPeriod = usePeriods((s) => s.setPeriod);
  const [tab, setTab] = useState<Tab>('overview');
  const range = resolvePeriod(period);
  const fallbackRate = business.default_tax_rate ?? taxRate;

  const { data, failed, retry } = useLoaded(
    async () => ({ ...(await loadPeriod(workspaceId, range)), before: await summarize(workspaceId, previousRange(range)), range }),
    [workspaceId, range.from.getTime(), range.to.getTime()],
  );
  const nothing = data && data.sales.length === 0 && data.returns.length === 0;
  const empty = (
    <div className="rounded-xl border border-line bg-surface">
      <EmptyState icon={BarChart3} title={t('analytics.empty')} hint={t('analytics.emptyHint')} />
    </div>
  );

  const content = () => {
    if (tab === 'inventory') return <LowStockAlerts onNavigate={onNavigate} />;
    if (failed) return <LoadError onRetry={retry} />;
    if (!data) return <Panel title={t(`analytics.tabs.${tab}`)}><SkeletonRows /></Panel>;
    const { summary } = data;
    if (tab === 'products') {
      return nothing ? empty : (
        <>
          <ProfitMarginAnalysis rows={productRows(data, fallbackRate)} />
          <TopProductsChart rows={productRows(data, fallbackRate)} />
        </>
      );
    }
    if (tab === 'performance') return nothing ? empty : <CashierPerformance data={data} />;
    return (
      <>
        <StatStrip
          stats={[
            { label: t('analytics.netSales'), value: money(summary.net) },
            { label: t('analytics.transactions'), value: formatNumber(summary.salesCount) },
            { label: t('analytics.averageSale'), value: money(summary.averageSale) },
            { label: t('analytics.refunds'), value: money(summary.refunds) },
            { label: t('analytics.discounts'), value: money(summary.discounts) },
          ]}
        />
        <Comparison now={summary} before={data.before} range={data.range} />
        {nothing ? empty : (
          <>
            <RevenueTrendsChart data={data} range={data.range} />
            <div className="grid gap-4 xl:grid-cols-5">
              <PaymentMethods summary={summary} className="xl:col-span-2" />
              <SalesHeatmap sales={data.sales} range={data.range} className="xl:col-span-3" />
            </div>
          </>
        )}
      </>
    );
  };

  return (
    <Page
      title={t('screen.analytics', { ns: 'nav' })}
      actions={canExport ? <ReportExporter range={range} fallbackRate={fallbackRate} /> : undefined}
      toolbar={
        <>
          <Segmented label={t('analytics.tabs.label')} value={tab} onChange={setTab} options={TABS.map((value) => ({ value, label: t(`analytics.tabs.${value}`) }))} />
          {tab !== 'inventory' && (
            <div className="ml-auto flex flex-wrap items-center gap-3">
              <span className="text-sm text-ink-muted">{rangeLabel(range)}</span>
              <DateRangePicker value={period} onChange={(next) => setPeriod('analytics', next)} />
            </div>
          )}
        </>
      }
    >
      {content()}
    </Page>
  );
};
