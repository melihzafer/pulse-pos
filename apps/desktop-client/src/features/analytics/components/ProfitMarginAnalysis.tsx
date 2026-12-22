import React from 'react';
import { useTranslation } from 'react-i18next';
import { roundMoney, sumMoney } from '@pulse/core-logic';
import { StatStrip } from '../../../components/ui';
import { formatPercent, money } from '../../../lib/format';
import type { ProductRow } from '../../reports/data';
import { LOW_MARGIN } from './TopProductsChart';

export const ProfitMarginAnalysis: React.FC<{ rows: ProductRow[] }> = ({ rows }) => {
  const { t } = useTranslation('reports');
  // A product without a cost price would count as pure profit, so it stays out of these figures
  const known = rows.filter((r) => !r.missingCost);
  const revenue = sumMoney(known.map((r) => r.netRevenue));
  const cost = sumMoney(known.map((r) => r.cost));
  const profit = roundMoney(revenue - cost);
  const margin = revenue > 0 ? (profit / revenue) * 100 : null;
  const low = known.filter((r) => r.margin !== null && r.margin < LOW_MARGIN).sort((a, b) => (a.margin ?? 0) - (b.margin ?? 0));
  const missing = rows.length - known.length;

  return (
    <div className="space-y-2">
      <StatStrip
        stats={[
          { label: t('margin.revenue'), value: money(revenue) },
          { label: t('margin.cost'), value: money(cost) },
          { label: t('margin.profit'), value: money(profit) },
          { label: t('margin.margin'), value: margin === null ? '–' : formatPercent(margin) },
        ]}
      />
      <p className="text-sm text-ink-muted">
        {t('margin.explain')}
        {missing > 0 && ` ${t('margin.missing', { count: missing })}`}
      </p>
      <p className="text-sm text-ink">
        {low.length === 0
          ? t('margin.allHealthy', { limit: formatPercent(LOW_MARGIN, 0) })
          : t('margin.lowList', {
            limit: formatPercent(LOW_MARGIN, 0),
            names: low.slice(0, 5).map((r) => `${r.name} (${formatPercent(r.margin ?? 0)})`).join(', '),
            count: low.length,
          })}
      </p>
    </div>
  );
};
