import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { eurToBgn, formatMoney, includedTax, sumMoney, useSettingsStore } from '@pulse/core-logic';
import { useBusiness } from '../../hooks/useBusiness';
import { formatNumber, formatPercent, money } from '../../lib/format';
import { openDisplayChannel, PAID_MS, type DisplayLine, type DisplayMessage, type Payment } from './displayChannel';

/** The second screen that faces the customer. It only shows what the till sends. */
export const CustomerDisplayScreen: React.FC = () => {
  const { t } = useTranslation('pos');
  const business = useBusiness();
  const { workspaceName, taxRate, enableDualCurrencyDisplay } = useSettingsStore();
  const [lines, setLines] = useState<DisplayLine[]>([]);
  const [paid, setPaid] = useState<Payment | null>(null);
  const end = useRef<HTMLLIElement>(null);

  useEffect(() => {
    const channel = openDisplayChannel();
    let timer: ReturnType<typeof setTimeout> | undefined;
    channel.onmessage = (event: MessageEvent<DisplayMessage>) => {
      const message = event.data;
      if (message.type === 'cart') {
        setLines(message.lines);
        // A new sale replaces the last one at once; an emptied cart leaves the change up
        if (message.lines.length > 0) {
          clearTimeout(timer);
          setPaid(null);
        }
      } else if (message.type === 'paid') {
        clearTimeout(timer);
        setPaid({ total: message.total, change: message.change });
        timer = setTimeout(() => setPaid(null), PAID_MS);
      }
    };
    channel.postMessage({ type: 'hello' } satisfies DisplayMessage);
    return () => {
      clearTimeout(timer);
      channel.close();
    };
  }, []);

  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [lines]);

  const shop = business.business_name || workspaceName;
  const total = sumMoney(lines.map((l) => l.subtotal));
  const saved = sumMoney(lines.map((l) => l.discount));
  const rate = business.default_tax_rate ?? taxRate;
  // A gift card is money, its tax is due when it is spent
  const tax = includedTax(sumMoney(lines.filter((l) => !l.giftCard).map((l) => l.subtotal)), rate);
  const bgn = (amount: number) => formatMoney(eurToBgn(amount), 'BGN');

  if (paid) {
    return (
      <main className="flex h-screen flex-col items-center justify-center gap-10 bg-surface p-8 text-center text-ink">
        <h1 className="text-5xl font-semibold">{t('display.thankYou')}</h1>
        {paid.change > 0 && (
          <div>
            <p className="text-3xl text-ink-muted">{t('display.change')}</p>
            <p className="mt-2 text-8xl font-semibold tabular-nums">{money(paid.change)}</p>
            {enableDualCurrencyDisplay && <p className="mt-2 text-3xl tabular-nums text-ink-muted">{bgn(paid.change)}</p>}
          </div>
        )}
        <p className="text-2xl tabular-nums text-ink-muted">{t('display.paidTotal', { total: money(paid.total) })}</p>
      </main>
    );
  }

  if (lines.length === 0) {
    return (
      <main className="flex h-screen flex-col items-center justify-center gap-3 bg-surface p-8 text-center text-ink">
        <h1 className="text-5xl font-semibold">{shop}</h1>
        <p className="text-2xl text-ink-muted">{t('display.welcome')}</p>
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col bg-surface text-ink">
      <header className="border-b border-line px-8 py-4">
        <h1 className="truncate text-2xl font-semibold">{shop}</h1>
      </header>
      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto px-8">
        {lines.map((line) => (
          <li key={line.id} className="flex items-baseline justify-between gap-6 py-4">
            <div className="min-w-0">
              <p className="text-2xl font-medium">{line.name}</p>
              <p className="mt-0.5 text-lg tabular-nums text-ink-muted">
                {formatNumber(line.quantity, 3)} × {money(line.unitPrice)}
              </p>
              {line.discount > 0 && (
                <p className="text-lg tabular-nums text-good">{t('display.saved', { amount: money(line.discount) })}</p>
              )}
            </div>
            <p className="shrink-0 text-2xl font-semibold tabular-nums">{money(line.subtotal)}</p>
          </li>
        ))}
        <li ref={end} aria-hidden />
      </ul>
      <footer className="flex items-end justify-between gap-6 border-t border-line bg-canvas px-8 py-5">
        <div className="space-y-1 text-xl tabular-nums text-ink-muted">
          {saved > 0 && <p className="text-good">{t('display.saved', { amount: money(saved) })}</p>}
          <p>{t('display.vatIncluded', { amount: money(tax), rate: formatPercent(rate) })}</p>
        </div>
        <div className="text-right">
          <p className="text-xl text-ink-muted">{t('display.total')}</p>
          <p className="text-7xl font-semibold tabular-nums">{money(total)}</p>
          {enableDualCurrencyDisplay && <p className="mt-1 text-2xl tabular-nums text-ink-muted">{bgn(total)}</p>}
        </div>
      </footer>
    </main>
  );
};
