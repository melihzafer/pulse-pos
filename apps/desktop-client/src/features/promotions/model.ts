import {
  PromotionTypeSchema, cartTotal, generateId, isPromotionRunning, lineGross, priceCart, promotionEnd, promotionStart, sumMoney,
  type CartItem, type LocalPromotion, type Product, type Promotion, type PromotionType,
} from '@pulse/core-logic';
import { locale, parseAmount, toDateInput } from '../../lib/format';

export const KINDS: readonly PromotionType[] = PromotionTypeSchema.options;
export const isSupported = (promo: Promotion) => KINDS.includes(promo.type);

export type Status = 'running' | 'notNow' | 'scheduled' | 'ended' | 'off' | 'unsupported';
export const STATUSES: readonly Status[] = ['running', 'notNow', 'scheduled', 'ended', 'off', 'unsupported'];

export const isUsedUp = (promo: Promotion) => Boolean(promo.max_uses) && (promo.times_used ?? 0) >= (promo.max_uses ?? 0);

export function statusOf(promo: Promotion, now = new Date()): Status {
  if (!isSupported(promo)) return 'unsupported';
  if (!promo.is_active) return 'off';
  if (isUsedUp(promo) || (promo.end_date && promotionEnd(promo.end_date) < now)) return 'ended';
  if (promo.start_date && promotionStart(promo.start_date) > now) return 'scheduled';
  return isPromotionRunning(promo, now) ? 'running' : 'notNow';
}

export interface Rules {
  product_id?: string;
  buy_qty?: number;
  get_qty?: number;
  discount_percent?: number;
  fixed_amount?: number;
  min_items?: number;
  min_amount?: number;
}
const RULE_KEYS: readonly (keyof Rules)[] = ['product_id', 'buy_qty', 'get_qty', 'discount_percent', 'fixed_amount', 'min_items', 'min_amount'];
export const rulesOf = (promo: Promotion) => (promo.rules ?? {}) as Rules;

export interface PromoForm {
  name: string;
  description: string;
  kind: PromotionType;
  percent: string;
  amount: string;
  buyQty: string;
  getQty: string;
  minItems: string;
  minAmount: string;
  scope: 'all' | 'chosen';
  productIds: string[];
  buyId: string;
  reward: 'same' | 'other';
  rewardId: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  days: number[];
  hoursFrom: string;
  hoursTo: string;
  minPurchase: string;
  maxUses: string;
  priority: number;
}

export type FieldName = keyof PromoForm;
export type ErrorKey = 'required' | 'percent' | 'amount' | 'count' | 'minItems' | 'products' | 'product' | 'sameProduct' | 'dateMissing' | 'endBeforeStart' | 'hoursRequired' | 'hoursEqual';
export type FormErrors = Partial<Record<FieldName, ErrorKey>>;

export const emptyForm = (): PromoForm => ({
  name: '', description: '', kind: 'discount_percent', percent: '10', amount: '', buyQty: '2', getQty: '1', minItems: '3', minAmount: '',
  scope: 'chosen', productIds: [], buyId: '', reward: 'same', rewardId: '',
  startDate: '', startTime: '', endDate: '', endTime: '', days: [], hoursFrom: '', hoursTo: '', minPurchase: '', maxUses: '', priority: 1,
});

const decimalSign = () => new Intl.NumberFormat(locale()).format(1.5).charAt(1);
const typed = (value: number | undefined) => (value === undefined || value === null ? '' : String(value).replace('.', decimalSign()));

/** A stored instant as the values of a date and a time input, in local time. The empty time means the whole day. */
export function toWhen(value: string | undefined, isEnd: boolean): { date: string; time: string } {
  if (!value) return { date: '', time: '' };
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { date: value, time: '' };
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return { date: '', time: '' };
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const wholeDay = isEnd ? time === '23:59' && at.getSeconds() === 59 : time === '00:00' && at.getSeconds() === 0;
  return { date: toDateInput(at), time: wholeDay ? '' : time };
}

function fromWhen(date: string, time: string, isEnd: boolean): Date | undefined {
  if (!date) return undefined;
  const at = new Date(`${date}T${time ? `${time}:00` : isEnd ? '23:59:59.999' : '00:00:00'}`);
  return Number.isNaN(at.getTime()) ? undefined : at;
}

/** Keeps the stored text when the person did not touch it, so saving never moves a time. */
function storedWhen(date: string, time: string, isEnd: boolean, before: string | undefined): string | undefined {
  const old = toWhen(before, isEnd);
  if (before && before.includes('T') && old.date === date && old.time === time) return before;
  return fromWhen(date, time, isEnd)?.toISOString();
}

export function formFrom(promo: Promotion): PromoForm {
  const rules = rulesOf(promo);
  const targets = promo.target_variants ?? [];
  const bogo = promo.type === 'bogo';
  const buyId = bogo ? targets[0] ?? rules.product_id ?? '' : '';
  const rewardId = bogo && rules.product_id && rules.product_id !== buyId ? rules.product_id : '';
  const start = toWhen(promo.start_date, false);
  const end = toWhen(promo.end_date, true);
  const base = emptyForm();
  return {
    ...base,
    name: promo.name,
    description: promo.description ?? '',
    kind: promo.type,
    percent: typed(rules.discount_percent ?? (bogo ? 100 : undefined)),
    amount: typed(rules.fixed_amount),
    buyQty: typed(rules.buy_qty ?? 1),
    getQty: typed(rules.get_qty ?? 1),
    minItems: typed(rules.min_items ?? 2),
    minAmount: typed(rules.min_amount),
    scope: targets.length ? 'chosen' : 'all',
    productIds: bogo ? [] : [...targets],
    buyId,
    reward: rewardId ? 'other' : 'same',
    rewardId,
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
    days: [...(promo.conditions?.days_of_week ?? [])],
    hoursFrom: promo.conditions?.time_range?.start ?? '',
    hoursTo: promo.conditions?.time_range?.end ?? '',
    minPurchase: promo.min_purchase_amount ? typed(promo.min_purchase_amount) : '',
    maxUses: promo.max_uses ? String(promo.max_uses) : '',
    priority: promo.priority ?? 0,
  };
}

const isCount = (text: string, min = 1) => /^\d+$/.test(text.trim()) && Number(text) >= min;
const isMoney = (text: string) => parseAmount(text) > 0;
const isPercent = (text: string) => { const n = parseAmount(text); return n >= 1 && n <= 100; };

export function validate(form: PromoForm): FormErrors {
  const errors: FormErrors = {};
  if (!form.name.trim()) errors.name = 'required';

  if (form.kind === 'fixed_amount') {
    if (!isMoney(form.amount)) errors.amount = 'amount';
  } else if (!isPercent(form.percent)) errors.percent = 'percent';
  if (form.kind === 'bogo') {
    if (!isCount(form.buyQty)) errors.buyQty = 'count';
    if (!isCount(form.getQty)) errors.getQty = 'count';
    if (!form.buyId) errors.buyId = 'product';
    if (form.reward === 'other') {
      if (!form.rewardId) errors.rewardId = 'product';
      else if (form.rewardId === form.buyId) errors.rewardId = 'sameProduct';
    }
  } else if (form.scope === 'chosen' && form.productIds.length === 0) errors.productIds = 'products';
  if (form.kind === 'bundle' && !isCount(form.minItems, 2)) errors.minItems = 'minItems';
  if (form.kind === 'tiered' && !isMoney(form.minAmount)) errors.minAmount = 'amount';

  if (form.startTime && !form.startDate) errors.startDate = 'dateMissing';
  if (form.endTime && !form.endDate) errors.endDate = 'dateMissing';
  const start = fromWhen(form.startDate, form.startTime, false);
  const end = fromWhen(form.endDate, form.endTime, true);
  if (start && end && end <= start) errors.endDate = 'endBeforeStart';

  if (form.kind === 'happy_hour' && (!form.hoursFrom || !form.hoursTo)) errors.hoursFrom = 'hoursRequired';
  else if (form.hoursFrom && form.hoursFrom === form.hoursTo) errors.hoursFrom = 'hoursEqual';

  if (form.minPurchase.trim() && !isMoney(form.minPurchase)) errors.minPurchase = 'amount';
  if (form.maxUses.trim() && !isCount(form.maxUses)) errors.maxUses = 'count';
  return errors;
}

/** The record the form stands for. Invalid numbers are left out, so it also serves the live preview. */
export function toPromotion(form: PromoForm, workspaceId: string, before?: LocalPromotion): LocalPromotion {
  const number = (text: string) => { const n = parseAmount(text); return Number.isFinite(n) ? n : undefined; };
  const percent = number(form.percent);
  const bogo = form.kind === 'bogo';

  // Keys this form does not know about stay as they were
  const rules: Record<string, unknown> = { ...(before ? rulesOf(before) : {}) };
  for (const key of RULE_KEYS) delete rules[key];
  const own: Rules =
    bogo ? { product_id: form.reward === 'other' ? form.rewardId : form.buyId, buy_qty: number(form.buyQty), get_qty: number(form.getQty), discount_percent: percent }
    : form.kind === 'fixed_amount' ? { fixed_amount: number(form.amount) }
    : form.kind === 'bundle' ? { min_items: number(form.minItems), discount_percent: percent }
    : form.kind === 'tiered' ? { min_amount: number(form.minAmount), discount_percent: percent }
    : { discount_percent: percent };

  const targets = bogo ? (form.buyId ? [form.buyId] : []) : form.scope === 'chosen' ? form.productIds : [];
  const hours = form.hoursFrom || form.hoursTo ? { start: form.hoursFrom || undefined, end: form.hoursTo || undefined } : undefined;
  const conditions = { ...before?.conditions, days_of_week: form.days.length && form.days.length < 7 ? [...form.days].sort((a, b) => a - b) : undefined, time_range: hours };

  return {
    ...before,
    id: before?.id ?? generateId(),
    workspace_id: before?.workspace_id ?? workspaceId,
    name: form.name.trim(),
    description: form.description.trim() || undefined,
    type: form.kind,
    rules: { ...rules, ...own },
    target_variants: targets.length ? targets : undefined,
    start_date: storedWhen(form.startDate, form.startTime, false, before?.start_date),
    end_date: storedWhen(form.endDate, form.endTime, true, before?.end_date),
    conditions: conditions.days_of_week || conditions.time_range || conditions.customer_groups ? conditions : undefined,
    min_purchase_amount: number(form.minPurchase),
    max_uses: isCount(form.maxUses) ? Number(form.maxUses) : undefined,
    priority: form.priority,
    is_active: before?.is_active ?? true,
    times_used: before?.times_used ?? 0,
    created_at: before?.created_at ?? new Date().toISOString(),
    _synced: false,
    _dirty: true,
  };
}

export interface Example {
  lines: { quantity: number; name: string }[];
  before: number;
  after: number;
}

const MAX_UNITS = 9999;
const line = (product: Product, quantity: number): CartItem => ({ id: generateId(), product, quantity, subtotal: 0 });

/** A small cart that qualifies for the offer, priced by the same engine as the register. */
export function exampleFor(promo: Promotion, products: Map<string, Product>, fallback: Product[]): Example | null {
  const rules = rulesOf(promo);
  const minimum = promo.min_purchase_amount ?? 0;
  let lines: CartItem[];

  if (promo.type === 'bogo') {
    const buy = products.get(promo.target_variants?.[0] ?? '');
    const reward = products.get(rules.product_id ?? '') ?? buy;
    if (!buy || !reward) return null;
    const buyQty = rules.buy_qty ?? 1;
    const getQty = rules.get_qty ?? 1;
    const oneDeal = sumMoney([buy.sale_price * buyQty, reward.sale_price * getQty]);
    if (oneDeal <= 0) return null;
    const deals = Math.max(1, Math.ceil(minimum / oneDeal));
    lines = buy.id === reward.id
      ? [line(buy, deals * (buyQty + getQty))]
      : [line(buy, deals * buyQty), line(reward, deals * getQty)];
  } else {
    const chosen = (promo.target_variants ?? []).map((id) => products.get(id)).filter((p): p is Product => Boolean(p));
    const product = (promo.target_variants?.length ? chosen : fallback).find((p) => p.sale_price > 0);
    if (!product) return null;
    const needed = promo.type === 'bundle' ? rules.min_items ?? 2 : promo.type === 'tiered' ? Math.ceil((rules.min_amount ?? 0) / product.sale_price) : 1;
    lines = [line(product, Math.max(1, needed, Math.ceil(minimum / product.sale_price)))];
  }
  if (lines.some((l) => !(l.quantity <= MAX_UNITS))) return null;

  // Dates, hours and limits decide when it runs, not what it does
  const always: Promotion = { ...promo, is_active: true, start_date: undefined, end_date: undefined, conditions: undefined, max_uses: undefined };
  const priced = priceCart(lines, [always]);
  return {
    lines: priced.map((l) => ({ quantity: l.quantity, name: l.product.name })),
    before: sumMoney(lines.map(lineGross)),
    after: cartTotal(priced),
  };
}
