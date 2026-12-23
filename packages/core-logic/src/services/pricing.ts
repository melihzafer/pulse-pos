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
  if (!buyId || (rules.product_id ?? buyId) === buyId) return; // one product: its lines already share

  const rewards = lines.filter((l) => applied.get(l.id)?.promotionId === promo.id);
  const total = sumMoney(rewards.map((l) => applied.get(l.id)!.amount));
  if (total <= 0) return;

  const buy = countOf(rules.buy_qty, 1);
  const get = countOf(rules.get_qty, 1);
  let needed = Math.floor(lines.filter((l) => l.product.id === buyId).reduce((sum, l) => sum + l.quantity, 0) / buy) * buy;
  needed = Math.min(needed, Math.ceil(rewards.reduce((sum, l) => sum + l.quantity, 0) / get) * buy);

  // Weighed by the units that belong to the deal, not by everything on the line
  let free = Math.floor(needed / buy) * get;
  const parts = rewards.map((line) => {
    const units = Math.min(line.quantity, free);
    free -= units;
    return { line, gross: unitPrice(line) * units };
  });
  for (const line of lines) {
    if (line.product.id !== buyId || applied.has(line.id) || needed <= 0) continue;
    const units = Math.min(line.quantity, needed);
    parts.push({ line, gross: roundMoney(unitPrice(line) * units) });
    needed -= units;
  }
  if (parts.length === rewards.length) return;

  const all = parts.reduce((sum, part) => sum + part.gross, 0);
  let left = total;
  parts.forEach((part, i) => {
    const amount = i === parts.length - 1 ? left : roundMoney((total * part.gross) / all);
    left = roundMoney(left - amount);
    applied.set(part.line.id, { amount, promotionId: promo.id });
  });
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
  }

  for (const promo of promotions) {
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
