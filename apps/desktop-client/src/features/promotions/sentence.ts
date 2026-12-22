import type { TFunction } from 'i18next';
import type { Product, Promotion } from '@pulse/core-logic';
import { formatDate, formatDateTime, formatPercent, locale, money } from '../../lib/format';
import { isSupported, rulesOf, toWhen } from './model';

/** Monday first, as the shop week is read */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];
/** 4 January 2026 was a Sunday, so day n of that week has weekday n */
export const dayName = (day: number) => new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(new Date(2026, 0, 4 + day));

export const percentText = (value: number) => formatPercent(value, 2);

export function productList(t: TFunction, ids: string[], products: Map<string, Product>): string {
  if (ids.length === 0) return t('what.allProducts');
  const names = ids.map((id) => products.get(id)?.name ?? t('what.gone'));
  if (names.length === 1) return names[0];
  if (names.length === 2) return t('what.two', { a: names[0], b: names[1] });
  return t('what.more', { a: names[0], b: names[1], count: names.length - 2 });
}

function daysText(t: TFunction, days: number[]): string {
  if (days.length === 0 || days.length === 7) return '';
  const positions = days.map((d) => WEEK.indexOf(d)).sort((a, b) => a - b);
  const inRow = positions.length >= 3 && positions.every((p, i) => i === 0 || p === positions[i - 1] + 1);
  return inRow
    ? t('what.dayRange', { from: dayName(WEEK[positions[0]]), to: dayName(WEEK[positions[positions.length - 1]]) })
    : positions.map((p) => dayName(WEEK[p])).join(', ');
}

/** What the promotion does, as one plain sentence built from its rules */
export function describe(t: TFunction, promo: Promotion, products: Map<string, Product>): string {
  if (!isSupported(promo)) return t('what.unsupported');
  const rules = rulesOf(promo);
  const targets = promo.target_variants ?? [];
  const all = targets.length === 0;
  const what = productList(t, targets, products);
  const percent = percentText(rules.discount_percent ?? (promo.type === 'bogo' ? 100 : 0));

  let offer: string;
  switch (promo.type) {
    case 'bogo': {
      const buyId = targets[0] ?? rules.product_id ?? '';
      const rewardId = rules.product_id ?? buyId;
      const free = (rules.discount_percent ?? 100) >= 100;
      const key = `what.bogo${free ? 'Free' : 'Off'}${rewardId === buyId ? '' : 'Other'}`;
      offer = t(key, {
        buy: rules.buy_qty ?? 1,
        get: rules.get_qty ?? 1,
        product: products.get(buyId)?.name ?? t('what.gone'),
        reward: products.get(rewardId)?.name ?? t('what.gone'),
        percent,
      });
      break;
    }
    case 'fixed_amount':
      offer = t(all ? 'what.amountAll' : 'what.amount', { amount: money(rules.fixed_amount), products: what });
      break;
    case 'bundle':
      offer = t('what.bundle', { percent, products: what, count: rules.min_items ?? 2 });
      break;
    case 'tiered':
      offer = t('what.tiered', { percent, products: what, amount: money(rules.min_amount) });
      break;
    default:
      offer = t('what.percent', { percent, products: what });
  }

  const { start, end } = promo.conditions?.time_range ?? {};
  const hours = start && end ? t('what.hours', { from: start, to: end }) : start ? t('what.after', { from: start }) : end ? t('what.until', { to: end }) : '';
  const when = [daysText(t, promo.conditions?.days_of_week ?? []), hours].filter(Boolean).join(' ');
  const minimum = promo.min_purchase_amount ? t('what.minPurchase', { amount: money(promo.min_purchase_amount) }) : '';
  const text = [offer, when, minimum].filter(Boolean).join(', ');
  return text.charAt(0).toLocaleUpperCase(locale()) + text.slice(1);
}

export function periodText(t: TFunction, promo: Promotion): string {
  // A time is only worth showing when the day does not start or end at midnight
  const show = (value: string, isEnd: boolean) => (toWhen(value, isEnd).time ? formatDateTime(value) : formatDate(value));
  const { start_date: start, end_date: end } = promo;
  if (start && end) return t('period.between', { from: show(start, false), to: show(end, true) });
  if (start) return t('period.from', { from: show(start, false) });
  if (end) return t('period.until', { to: show(end, true) });
  return t('period.always');
}
