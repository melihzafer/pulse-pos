import React from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import type { LocalSale } from '@pulse/core-logic';
import { Panel } from '../../../components/ui';
import { formatNumber, locale } from '../../../lib/format';
import { heat } from '../../reports/data';
import type { Range } from '../../reports/period';

const SHADES = ['bg-accent/10', 'bg-accent/25', 'bg-accent/45', 'bg-accent text-white'];

// 1 January 2024 was a Monday
const weekdayName = (index: number, length: 'short' | 'long') =>
  new Intl.DateTimeFormat(locale(), { weekday: length }).format(new Date(2024, 0, 1 + index));
const hourName = (hour: number) => `${String(hour % 24).padStart(2, '0')}:00`;

export const SalesHeatmap: React.FC<{ sales: LocalSale[]; range: Range; className?: string }> = ({ sales, range, className }) => {
  const { t } = useTranslation('reports');
  const { counts, hours, peak } = heat(sales, range);

  return (
    <Panel title={t('heatmap.title')} description={t('heatmap.description')} className={className}>
      {!peak ? <p className="text-sm text-ink-muted">{t('analytics.empty')}</p> : (
        <>
          <p className="mb-3 text-sm text-ink">
            {t(peak.weeks > 1 ? 'heatmap.peakAcross' : 'heatmap.peak', {
              day: weekdayName(peak.weekday, 'long'),
              from: hourName(peak.hour),
              to: hourName(peak.hour + 1),
              count: peak.count,
              weeks: peak.weeks,
              average: formatNumber(peak.count / Math.max(1, peak.weeks), 1),
            })}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full table-fixed border-separate border-spacing-0.5 text-xs tabular-nums">
              <caption className="sr-only">{t('heatmap.title')}</caption>
              <thead>
                <tr className="text-ink-faint">
                  <td className="w-10" />
                  {hours.map((h) => <th key={h} scope="col" className="font-normal">{String(h).padStart(2, '0')}</th>)}
                </tr>
              </thead>
              <tbody>
                {counts.map((day, weekday) => (
                  <tr key={weekday}>
                    <th scope="row" className="text-left font-normal text-ink-muted">{weekdayName(weekday, 'short')}</th>
                    {hours.map((h) => (
                      <td
                        key={h}
                        title={t('heatmap.cell', { day: weekdayName(weekday, 'long'), from: hourName(h), count: day[h] })}
                        className={clsx('h-7 rounded text-center', day[h] ? SHADES[Math.ceil((day[h] / peak.count) * SHADES.length) - 1] : 'bg-surface-sunken')}
                      >
                        {day[h] || <span className="sr-only">0</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Panel>
  );
};
