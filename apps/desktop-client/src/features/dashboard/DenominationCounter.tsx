import React from 'react';
import { useTranslation } from 'react-i18next';
import { sumMoney } from '@pulse/core-logic';
import { Input } from '../../components/ui';
import { money } from '../../lib/format';

const NOTES = [500, 200, 100, 50, 20, 10, 5];
const COINS = [2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];

export type Counts = Record<string, string>;

export const countedTotal = (counts: Counts) =>
  sumMoney([...NOTES, ...COINS].map((value) => value * (Number(counts[value]) || 0)));

export const DenominationCounter: React.FC<{ counts: Counts; onChange: (counts: Counts) => void }> = ({ counts, onChange }) => {
  const { t } = useTranslation('cash');

  // Enter moves to the next row, as people expect while counting; it must not submit a half count
  const nextRow = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const form = e.currentTarget.form;
    if (e.repeat || !form) return;
    const rows = [...form.querySelectorAll<HTMLInputElement>('input[data-denomination]')];
    const next = rows[rows.indexOf(e.currentTarget) + 1];
    if (next) next.focus();
    else form.querySelector<HTMLButtonElement>('button[type=submit]')?.focus();
  };

  const column = (title: string, values: number[]) => (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-semibold text-ink">{title}</legend>
      <div className="space-y-1.5">
        {values.map((value) => (
          <label key={value} className="flex items-center gap-3 text-sm">
            <span className="w-16 shrink-0 text-right tabular-nums text-ink">{money(value)}</span>
            <Input
              inputMode="numeric"
              data-denomination
              onKeyDown={nextRow}
              aria-label={t('close.piecesOf', { amount: money(value) })}
              className="!h-8 !w-20 text-right tabular-nums"
              value={counts[value] ?? ''}
              onChange={(e) => onChange({ ...counts, [value]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
            />
            <span className="min-w-0 flex-1 text-right tabular-nums text-ink-muted">{money(value * (Number(counts[value]) || 0))}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <div className="grid grid-cols-2 gap-8">
      {column(t('close.notes'), NOTES)}
      {column(t('close.coins'), COINS)}
    </div>
  );
};
