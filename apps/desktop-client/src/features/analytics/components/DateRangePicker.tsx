import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input, Segmented, Select } from '../../../components/ui';
import { toDateInput } from '../../../lib/format';
import { resolvePeriod, type Period, type PeriodKey } from '../../reports/period';

const ALL: PeriodKey[] = ['today', 'yesterday', '7d', '30d', 'week', 'month', 'year', 'custom'];
const QUICK: PeriodKey[] = ['today', 'yesterday', '7d', '30d', 'custom'];

/** Anything earlier is a year that is still being typed */
const FLOOR = '2000-01-01';

/** Keeps what is being typed, and reports only full, sensible dates */
const DateInput: React.FC<{ label: string; value: string; onPick: (day: string) => void }> = ({ label, value, onPick }) => {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Input
      type="date"
      className="!w-auto"
      aria-label={label}
      value={text}
      min={FLOOR}
      max={toDateInput()}
      onChange={(e) => { setText(e.target.value); if (e.target.value >= FLOOR && e.target.value <= toDateInput()) onPick(e.target.value); }}
      // An emptied or half typed date goes back to the day on screen
      onBlur={() => setText(value)}
    />
  );
};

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
            <DateInput
              key={field}
              label={t(field === 'fromDate' ? 'period.from' : 'period.to')}
              value={value[field]}
              onPick={(day) => onChange({ ...value, [field]: day })}
            />
          ))}
        </div>
      )}
    </div>
  );
};
