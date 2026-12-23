import type { CartItem, Promotion } from '../types';
import { roundMoney, sumMoney } from '../utils/money';

interface PromotionRules {
  /** bogo: the product that becomes cheaper. target_variants holds the product to buy. */
  product_id?: string;
  buy_qty?: number;
  get_qty?: number;
  discount_percent?: number;
  fixed_amount?: number;
  min_items?: number;
  min_amount?: number;
}

const rulesOf = (promo: Promotion) => (promo.rules ?? {}) as PromotionRules;
const percentOf = (value: number | undefined, fallback = 0) => {
  const n = Number(value ?? fallback);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
};
const countOf = (value: number | undefined, fallback: number) => Math.max(1, Math.floor(Number(value) || fallback));

export const unitPrice = (item: CartItem) => item.priceOverride ?? item.product.sale_price;
export const lineGross = (item: CartItem) => roundMoney(unitPrice(item) * item.quantity);
/** Gift cards are money and redeemed gifts are already paid: neither gets a discount. */
const canDiscount = (item: CartItem) => !item.giftCard && !item.redeemedFromPifId && lineGross(item) > 0;

/** Older promotions store a date without a time, which means the whole local day. */
export const promotionStart = (date: string) => new Date(date.length === 10 ? `${date}T00:00:00` : date);
export const promotionEnd = (date: string) => new Date(date.length === 10 ? `${date}T23:59:59.999` : date);

/** Date range, weekday, hours and usage limit. A range such as 22:00 to 02:00 runs past midnight. */
export function isPromotionRunning(promo: Promotion, now = new Date()): boolean {
  if (!promo.is_active) return false;
  if (promo.start_date && promotionStart(promo.start_date) > now) return false;
  if (promo.end_date && promotionEnd(promo.end_date) < now) return false;
  if (promo.max_uses && (promo.times_used ?? 0) >= promo.max_uses) return false;

  const days = promo.conditions?.days_of_week;
  const { start, end } = promo.conditions?.time_range ?? {};
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const overnight = Boolean(start && end && start > end);
  let day = now.getDay();

  if (overnight) {
    if (time < start! && time > end!) return false;
    if (time <= end!) day = (day + 6) % 7; // after midnight it still belongs to the evening before
  } else {
    if (start && time < start) return false;
    if (end && time > end) return false;
  }
  return !days?.length || days.includes(day);
}

/** Can this promotion lower the price of the product? For badges in the product grid. */
export function promotionCovers(promo: Promotion, productId: string): boolean {
  const targets = promo.target_variants ?? [];
  if (promo.type === 'bogo') return targets.includes(productId) || rulesOf(promo).product_id === productId;
  return targets.length === 0 || targets.includes(productId);
}

/** Money taken off each line, by line id. Lines without a discount are absent. */
function discountsFor(promo: Promotion, lines: CartItem[]): Map<string, number> {
  const rules = rulesOf(promo);
  const targets = promo.target_variants ?? [];
  const matching = targets.length ? lines.filter((l) => targets.includes(l.product.id)) : lines;
  const percent = percentOf(rules.discount_percent);
  const byPercent = () => new Map(matching.map((l) => [l.id, roundMoney((lineGross(l) * percent) / 100)]));
  const quantity = (items: CartItem[]) => items.reduce((sum, l) => sum + l.quantity, 0);

  switch (promo.type) {
    case 'discount_percent':
    case 'happy_hour':
      return byPercent();
    case 'fixed_amount': {
      const off = Math.max(0, Number(rules.fixed_amount) || 0);
      return new Map(matching.map((l) => [l.id, Math.min(lineGross(l), roundMoney(off * l.quantity))]));
    }
    case 'bundle':
      return quantity(matching) >= countOf(rules.min_items, 2) ? byPercent() : new Map();
    case 'tiered':
      return sumMoney(matching.map(lineGross)) >= (Number(rules.min_amount) || 0) ? byPercent() : new Map();
    case 'bogo': {
      const buyId = targets[0] ?? rules.product_id;
      const rewardId = rules.product_id ?? buyId;
      const buy = countOf(rules.buy_qty, 1);
      const get = countOf(rules.get_qty, 1);
      const off = percentOf(rules.discount_percent, 100);
      const bought = quantity(lines.filter((l) => l.product.id === buyId));
      const deals = Math.floor(buyId === rewardId ? bought / (buy + get) : bought / buy);
      const result = new Map<string, number>();
      let left = deals * get;
      for (const l of lines) {
        if (l.product.id !== rewardId || left <= 0) continue;
        const units = Math.min(l.quantity, left);
        result.set(l.id, roundMoney((unitPrice(l) * units * off) / 100));
        left -= units;
      }
      return result;
    }
    default:
      return new Map();
  }
}

/**
 * "Buy one, get one" is one deal: its discount is shared by the paid and the free units,
 * so that giving back either one returns only its own share. A bought line that another
 * offer already uses keeps that offer.
 */
function shareDeal(promo: Promotion, lines: CartItem[], applied: Map<string, { amount: number; promotionId: string }>) {
  const rules = rulesOf(promo);
  const buyId = promo.target_variants?.[0] ?? rules.product_id;
  if (!buyId) return;
  const rewardId = rules.product_id ?? buyId;
  const same = rewardId === buyId;

  const total = sumMoney(lines.map((l) => (applied.get(l.id)?.promotionId === promo.id ? applied.get(l.id)!.amount : 0)));
  if (total <= 0) return;

  const buy = countOf(rules.buy_qty, 1);
  const get = countOf(rules.get_qty, 1);
  const bought = lines.filter((l) => l.product.id === buyId).reduce((sum, l) => sum + l.quantity, 0);
  const deals = Math.floor(same ? bought / (buy + get) : bought / buy);

  // Each line takes part with the units it gives to the deal: free ones first, then paid ones
  // Free units are walked as discountsFor gave them out, so a line another offer holds still uses its share
  const units = new Map<CartItem, number>();
  let free = deals * get;
  let rewarded = 0;
  for (const line of lines) {
    if (line.product.id !== rewardId || free <= 0) continue;
    const given = Math.min(line.quantity, free);
    free -= given;
    if (applied.get(line.id)?.promotionId === promo.id) {
      units.set(line, given);
      rewarded += given;
    }
  }
  // Only as many paid units as the free ones actually in the cart were earned with
  let paid = Math.min(deals, Math.ceil(Math.round(rewarded * 1000) / 1000 / get)) * buy;
  for (const line of lines) {
    const mine = units.get(line);
    if (line.product.id !== buyId || paid <= 0 || (mine === undefined && applied.has(line.id))) continue;
    const given = Math.min(line.quantity - (mine ?? 0), paid);
    paid -= given;
    if (given > 0) units.set(line, (mine ?? 0) + given);
  }
  if (units.size < 2) return; // a single line already carries the whole deal

  const parts = [...units].map(([line, count]) => ({ line, weight: unitPrice(line) * count }));
  const all = parts.reduce((sum, part) => sum + part.weight, 0);
  if (!(all > 0)) return;
  // Rounded on the running total, so the parts add up exactly and none goes below zero
  let seen = 0;
  for (const part of parts) {
    const before = roundMoney((total * seen) / all);
    seen += part.weight;
    applied.set(part.line.id, { amount: roundMoney(roundMoney((total * seen) / all) - before), promotionId: promo.id });
  }
}

/**
 * Prices a cart from scratch: old discounts are dropped, then each line gets at most
 * one promotion. Higher priority goes first; at equal priority the one that saves the
 * customer more. A line can never cost less than zero.
 */
export function priceCart(items: CartItem[], promotions: Promotion[], now = new Date()): CartItem[] {
  const applied = new Map<string, { amount: number; promotionId: string }>();
  const eligible = items.filter(canDiscount);
  const cartTotal = sumMoney(eligible.map(lineGross));

  const offers = promotions
    .filter((p) => isPromotionRunning(p, now) && cartTotal >= (p.min_purchase_amount ?? 0))
    .map((promo) => ({ promo, discounts: discountsFor(promo, eligible) }));

  /** What an offer still saves on the lines nothing has claimed yet */
  const saves = (discounts: Map<string, number>) => sumMoney([...discounts].filter(([id]) => !applied.has(id)).map(([, amount]) => amount));
  while (offers.length > 0) {
    offers.sort((a, b) => (b.promo.priority ?? 0) - (a.promo.priority ?? 0) || saves(b.discounts) - saves(a.discounts));
    const { promo, discounts } = offers.shift()!;
    for (const [lineId, amount] of discounts) {
      if (amount > 0 && !applied.has(lineId)) applied.set(lineId, { amount, promotionId: promo.id });
    }
    // In order of priority, so the deal keeps its paid lines from the offers after it
    if (promo.type === 'bogo') shareDeal(promo, eligible, applied);
  }

  return items.map((item) => {
    const gross = lineGross(item);
    const deal = applied.get(item.id);
    const discount = Math.min(gross, deal?.amount ?? 0);
    return { ...item, discount, appliedPromotionId: deal?.promotionId, subtotal: roundMoney(gross - discount) };
  });
}

export const cartTotal = (items: CartItem[]) => sumMoney(items.map((i) => i.subtotal));
