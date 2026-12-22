import React from 'react';
import { useTranslation } from 'react-i18next';
import { Input, Segmented, Select } from '../../../components/ui';
import { toDateInput } from '../../../lib/format';
import { resolvePeriod, type Period, type PeriodKey } from '../../reports/period';

const ALL: PeriodKey[] = ['today', 'yesterday', '7d', '30d', 'week', 'month', 'year', 'custom'];
const QUICK: PeriodKey[] = ['today', 'yesterday', '7d', '30d', 'custom'];

interface DateRangePickerProps {
  value: Period;
  onChange: (period: Period) => void;
  /** Buttons for the short list, used where the period changes all the time */
  quick?: boolean;
}

export const DateRangePicker: React.FC<DateRangePickerProps> = ({ value, onChange, quick }) => {
  const { t } = useTranslation('reports');
  const label = (key: PeriodKey) => t(`period.${key}`);

  const pick = (key: PeriodKey) => {
    if (key !== 'custom') return onChange({ ...value, key });
    // Custom starts from the dates that were on screen
    const { from, to } = resolvePeriod(value);
    onChange({ key, fromDate: toDateInput(from), toDate: toDateInput(to) });
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {quick ? (
        <Segmented label={t('period.label')} value={value.key} onChange={pick} options={QUICK.map((key) => ({ value: key, label: label(key) }))} />
      ) : (
        <Select aria-label={t('period.label')} className="!w-auto min-w-40" value={value.key} onChange={(e) => pick(e.target.value as PeriodKey)}>
          {ALL.map((key) => <option key={key} value={key}>{label(key)}</option>)}
        </Select>
      )}
      {value.key === 'custom' && (
        <div className="flex items-center gap-2">
          {(['fromDate', 'toDate'] as const).map((field) => (
            <Input
              key={field}
              type="date"
              className="!w-auto"
              aria-label={t(field === 'fromDate' ? 'period.from' : 'period.to')}
              value={value[field]}
              max={toDateInput()}
              // An emptied date field keeps the previous day, the screen never goes blank
              onChange={(e) => { if (e.target.value) onChange({ ...value, [field]: e.target.value }); }}
            />
          ))}
        </div>
      )}
    </div>
  );
};
