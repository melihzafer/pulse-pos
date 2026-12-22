import React from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useSettingsStore } from '@pulse/core-logic';
import { Panel } from '../../components/ui';
import { getChartColors } from '../../lib/chartColors';
import { formatNumber, money } from '../../lib/format';

export interface HourTotal {
  hour: number;
  total: number;
}

export const SalesByHour: React.FC<{ hours: HourTotal[] }> = ({ hours }) => {
  const { t } = useTranslation('cash');
  const colors = getChartColors(useSettingsStore((s) => s.theme) === 'dark');
  const label = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

  return (
    <Panel title={t('home.byHour')}>
      {hours.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('home.noSalesYet')}</p>
      ) : (
        <div className="h-48" role="img" aria-label={hours.filter((h) => h.total > 0).map((h) => `${label(h.hour)} ${money(h.total)}`).join(', ')}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={hours} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={colors.gridLine} />
              <XAxis dataKey="hour" tickFormatter={label} tick={{ fill: colors.textMuted, fontSize: 12 }} axisLine={{ stroke: colors.border }} tickLine={false} />
              <YAxis width={44} tickFormatter={(v: number) => formatNumber(v)} tick={{ fill: colors.textMuted, fontSize: 12 }} axisLine={false} tickLine={false} />
              <Tooltip
                cursor={{ fill: colors.gridLine }}
                contentStyle={{ background: colors.background, border: `1px solid ${colors.border}`, borderRadius: 8, fontSize: 13 }}
                labelStyle={{ color: colors.text }}
                labelFormatter={(hour) => label(Number(hour))}
                formatter={(value) => [money(Number(value)), t('totals.sales')]}
              />
              <Bar dataKey="total" fill={colors.primary} radius={[3, 3, 0, 0]} maxBarSize={32} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
};
