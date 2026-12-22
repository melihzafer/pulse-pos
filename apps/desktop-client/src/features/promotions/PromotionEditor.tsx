import React, { useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { db, logActivity, useAuthStore, useSettingsStore, type LocalPromotion, type PromotionType } from '@pulse/core-logic';
import { Button, Field, Input, Modal, Select, Textarea, confirm } from '../../components/ui';
import { money, parseAmount, toDateInput } from '../../lib/format';
import { useUnsavedChanges } from '../../lib/unsaved';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { ProductPicker, type PickerProduct } from './ProductPicker';
import { KINDS, emptyForm, exampleFor, formFrom, statusOf, toPromotion, validate, type FieldName, type PromoForm } from './model';
import { WEEK, dayName, describe, percentText } from './sentence';

const PRESETS = [10, 25, 50, 75, 100];
const PRIORITIES = [0, 1, 2, 3];

const choice = (checked: boolean) =>
  clsx('flex cursor-pointer gap-3 rounded-lg border px-3 py-2.5 transition-colors', checked ? 'border-accent bg-accent-soft' : 'border-line-strong hover:bg-surface-sunken');

const Step: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-3 border-t border-line pt-4 first:border-t-0 first:pt-0">
    <h3 className="text-base font-semibold text-ink">{title}</h3>
    {children}
  </section>
);

interface PromotionEditorProps {
  /** Absent for a new promotion */
  promotion?: LocalPromotion;
  items: PickerProduct[];
  onClose: () => void;
}

export const PromotionEditor: React.FC<PromotionEditorProps> = ({ promotion, items, onClose }) => {
  const { t } = useTranslation('promotions');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canEdit = useAuthStore((s) => s.hasPermission)('inventory.edit');
  const [initial] = useState<PromoForm>(() => (promotion ? formFrom(promotion) : emptyForm()));
  const [form, setForm] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  // Hours the happy hour filled in itself and nobody has edited since
  const autoHours = useRef({ from: false, to: false });
  const body = useRef<HTMLDivElement>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useUnsavedChanges(dirty);

  const set = <K extends FieldName>(key: K, value: PromoForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const errors = validate(form);
  const errorText = (field: FieldName) => {
    const key = errors[field];
    return submitted && key ? t(`error.${key}`) : undefined;
  };

  const products = useMemo(() => new Map(items.map((i) => [i.product.id, i.product])), [items]);
  const everything = useMemo(() => items.map((i) => i.product), [items]);
  const bogo = form.kind === 'bogo';

  useBarcodeScanner({
    onScan: (code) => {
      const match = items.find((i) => i.codes.includes(code));
      if (!match) { toast.error(t('picker.unknownCode', { code })); return; }
      const { id, name } = match.product;
      setForm((f) => {
        if (f.kind !== 'bogo') return { ...f, scope: 'chosen', productIds: f.productIds.includes(id) ? f.productIds : [...f.productIds, id] };
        const atReward = f.reward === 'other' && (Boolean(document.activeElement?.closest('[data-picker="reward"]')) || Boolean(f.buyId && !f.rewardId));
        return atReward ? { ...f, rewardId: id } : { ...f, buyId: id };
      });
      toast.success(t('picker.scanned', { name }));
    },
  });

  // The preview only speaks when the numbers and products make sense
  const ruleFields: FieldName[] = ['percent', 'amount', 'buyQty', 'getQty', 'minItems', 'minAmount', 'productIds', 'buyId', 'rewardId'];
  const ready = !ruleFields.some((f) => errors[f]);
  const draft = toPromotion(form, workspaceId, promotion);
  const example = ready ? exampleFor(draft, products, everything) : null;
  const status = statusOf(draft);

  const amount = parseAmount(form.amount);
  const cheapest = (form.scope === 'all' ? everything : form.productIds.map((id) => products.get(id)))
    .flatMap((p) => (p && p.sale_price > 0 ? [p] : []))
    .sort((a, b) => a.sale_price - b.sale_price)[0];
  const tooMuch = form.kind === 'fixed_amount' && cheapest && amount > cheapest.sale_price
    ? t('field.amountAbove', { name: cheapest.name, price: money(cheapest.sale_price) })
    : undefined;

  const close = async () => {
    if (busy.current) return;
    if (dirty && !(await confirm({ title: t('discard.title'), message: t('discard.message'), confirmLabel: t('discard.confirm'), danger: true }))) return;
    onClose();
  };

  const save = async () => {
    if (busy.current || !canEdit) return;
    setSubmitted(true);
    if (Object.keys(errors).length > 0) {
      requestAnimationFrame(() => {
        const bad = body.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        bad?.focus();
        bad?.scrollIntoView({ block: 'center' });
      });
      return;
    }
    busy.current = true;
    setSaving(true);
    const next = toPromotion(form, workspaceId, promotion);
    try {
      await db.transaction('rw', db.promotions, async () => {
        const current = await db.promotions.get(next.id);
        // Sales made while the dialog was open have counted uses; keep them
        await db.promotions.put(current ? { ...next, is_active: current.is_active, times_used: current.times_used } : next);
      });
    } catch (error) {
      console.error('Promotion was not saved:', error);
      toast.error(t('toast.saveFailed', { name: next.name }));
      busy.current = false;
      setSaving(false);
      return;
    }
    await logActivity(promotion ? 'update' : 'create', 'promotion', t(promotion ? 'log.updated' : 'log.created', { name: next.name, what: describe(t, next, products) }), next.id);
    toast.success(t(promotion ? 'toast.saved' : 'toast.created', { name: next.name }));
    onClose();
  };

  // A new happy hour starts with the usual evening hours. They leave with it again,
  // or the next kind would silently run for two hours a day only.
  const pickKind = (kind: PromotionType) => {
    const next: PromoForm = { ...form, kind, percent: kind === 'bogo' ? '100' : form.kind === 'bogo' ? '10' : form.percent };
    const auto = autoHours.current;
    if (kind === 'happy_hour') {
      autoHours.current = { from: !form.hoursFrom, to: !form.hoursTo };
      next.hoursFrom = form.hoursFrom || '17:00';
      next.hoursTo = form.hoursTo || '19:00';
    } else {
      if (auto.from) next.hoursFrom = '';
      if (auto.to) next.hoursTo = '';
      autoHours.current = { from: false, to: false };
    }
    setForm(next);
  };

  // Editing either hour makes the whole time window the person's own
  const setHours = (field: 'hoursFrom' | 'hoursTo', value: string) => {
    autoHours.current = { from: false, to: false };
    set(field, value);
  };

  // Enter on a radio or checkbox would send the form. It picks that choice instead.
  const pickOnEnter = (e: React.KeyboardEvent) => {
    const el = e.target;
    if (e.key !== 'Enter' || !(el instanceof HTMLInputElement) || (el.type !== 'radio' && el.type !== 'checkbox')) return;
    e.preventDefault();
    el.click();
  };

  const example1 = (kind: PromotionType) => t(`kind.${kind}.example`, { percent: percentText(kind === 'tiered' ? 5 : kind === 'happy_hour' ? 20 : 10), amount: money(kind === 'tiered' ? 20 : 0.5) });

  const numberField = (field: 'amount' | 'buyQty' | 'getQty' | 'minItems' | 'minAmount', label: string, hint?: string) => (
    <Field label={label} hint={hint} error={errorText(field)} required className="w-44">
      <Input value={form[field]} inputMode={field === 'amount' || field === 'minAmount' ? 'decimal' : 'numeric'} onChange={(e) => set(field, e.target.value)} />
    </Field>
  );

  const percentField = (
    <div>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <Field label={bogo ? t('field.rewardPercent') : t('field.percent')} hint={bogo ? t('field.rewardPercentHint') : undefined} error={errorText('percent')} required className="w-44">
          <Input value={form.percent} inputMode="decimal" onChange={(e) => set('percent', e.target.value)} />
        </Field>
        <div role="group" aria-label={t('field.presets')} className="flex flex-wrap gap-1.5 sm:mt-[1.625rem]">
          {PRESETS.map((value) => {
            const on = parseAmount(form.percent) === value;
            return (
              <Button key={value} aria-pressed={on} onClick={() => set('percent', String(value))} className={on ? '!border-accent !bg-accent-soft !text-accent-ink' : undefined}>
                {bogo && value === 100 ? t('field.free') : percentText(value)}
              </Button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <Modal
      open
      size="xl"
      title={promotion ? t('editor.editTitle', { name: promotion.name }) : t('editor.newTitle')}
      onClose={() => void close()}
      onSubmit={() => void save()}
      dismissible={!saving}
      footer={
        <>
          {submitted && Object.keys(errors).length > 0 && <p className="mr-auto text-sm text-bad">{t('editor.fix')}</p>}
          <Button onClick={() => void close()} disabled={saving}>{t('editor.cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canEdit}>{promotion ? t('editor.save') : t('editor.create')}</Button>
        </>
      }
    >
      <div ref={body} onKeyDown={pickOnEnter} className="grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_17rem] lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-5">
          <Step title={t('step.name')}>
            <Field label={t('field.name')} error={errorText('name')} required>
              <Input value={form.name} data-autofocus maxLength={80} onChange={(e) => set('name', e.target.value)} />
            </Field>
            <Field label={t('field.description')} hint={t('field.descriptionHint')}>
              <Textarea value={form.description} rows={2} onChange={(e) => set('description', e.target.value)} />
            </Field>
          </Step>

          <Step title={t('step.kind')}>
            <div role="radiogroup" aria-label={t('step.kind')} className="grid gap-2 sm:grid-cols-2">
              {KINDS.map((kind) => (
                <label key={kind} className={choice(form.kind === kind)}>
                  <input type="radio" name="promo-kind" checked={form.kind === kind} onChange={() => pickKind(kind)} className="mt-0.5 h-4 w-4 shrink-0 accent-accent" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{t(`kind.${kind}.label`)}</span>
                    <span className="block text-sm text-ink-muted">{example1(kind)}</span>
                  </span>
                </label>
              ))}
            </div>
          </Step>

          <Step title={t('step.numbers')}>
            {bogo && (
              <div className="flex flex-wrap gap-4">
                {numberField('buyQty', t('field.buyQty'))}
                {numberField('getQty', t('field.getQty'))}
              </div>
            )}
            {form.kind === 'bundle' && numberField('minItems', t('field.minItems'), t('field.minItemsHint'))}
            {form.kind === 'tiered' && numberField('minAmount', t('field.minAmount'), t('field.minAmountHint'))}
            {form.kind === 'fixed_amount' ? (
              <div>
                {numberField('amount', t('field.amount'))}
                {tooMuch && <p className="mt-1.5 text-sm text-warn" role="status">{tooMuch}</p>}
              </div>
            ) : percentField}
          </Step>

          <Step title={t('step.products')}>
            {bogo ? (
              <>
                <ProductPicker id="buy" label={t('field.buyProduct')} items={items} selected={form.buyId ? [form.buyId] : []} onChange={(ids) => set('buyId', ids[0] ?? '')} error={errorText('buyId')} />
                <div role="radiogroup" aria-label={t('field.reward')}>
                  <p className="mb-1.5 text-sm font-medium text-ink">{t('field.reward')}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(['same', 'other'] as const).map((reward) => (
                      <label key={reward} className={choice(form.reward === reward)}>
                        <input type="radio" name="promo-reward" checked={form.reward === reward} onChange={() => set('reward', reward)} className="mt-0.5 h-4 w-4 shrink-0 accent-accent" />
                        <span className="text-sm font-medium text-ink">{t(`reward.${reward}`)}</span>
                      </label>
                    ))}
                  </div>
                </div>
                {form.reward === 'other' && (
                  <ProductPicker id="reward" label={t('field.rewardProduct')} items={items} selected={form.rewardId ? [form.rewardId] : []} onChange={(ids) => set('rewardId', ids[0] ?? '')} error={errorText('rewardId')} />
                )}
              </>
            ) : (
              <>
                <div role="radiogroup" aria-label={t('step.products')} className="grid gap-2 sm:grid-cols-2">
                  {(['chosen', 'all'] as const).map((scope) => (
                    <label key={scope} className={choice(form.scope === scope)}>
                      <input type="radio" name="promo-scope" checked={form.scope === scope} onChange={() => set('scope', scope)} className="mt-0.5 h-4 w-4 shrink-0 accent-accent" />
                      <span className="text-sm font-medium text-ink">{t(`scope.${scope}`)}</span>
                    </label>
                  ))}
                </div>
                {form.scope === 'chosen' && (
                  <ProductPicker id="targets" multiple label={t('field.products')} items={items} selected={form.productIds} onChange={(ids) => set('productIds', ids)} error={errorText('productIds')} />
                )}
              </>
            )}
          </Step>

          <Step title={t('step.when')}>
            <div className="grid grid-cols-2 gap-4">
              <Field label={t('field.startDate')} error={errorText('startDate')}>
                <Input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
              </Field>
              <Field label={t('field.startTime')} hint={t('field.startTimeHint')}>
                <Input type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
              </Field>
              <Field label={t('field.endDate')} error={errorText('endDate')}>
                <Input type="date" value={form.endDate} min={form.startDate || (promotion ? undefined : toDateInput())} onChange={(e) => set('endDate', e.target.value)} />
              </Field>
              <Field label={t('field.endTime')} hint={t('field.endTimeHint')}>
                <Input type="time" value={form.endTime} onChange={(e) => set('endTime', e.target.value)} />
              </Field>
            </div>
            <div role="group" aria-label={t('field.days')}>
              <p className="mb-1.5 text-sm font-medium text-ink">{t('field.days')}</p>
              <div className="flex flex-wrap gap-1.5">
                {WEEK.map((day) => {
                  const on = form.days.includes(day);
                  return (
                    <Button key={day} aria-pressed={on} onClick={() => set('days', on ? form.days.filter((d) => d !== day) : [...form.days, day])} className={clsx('min-w-[3.5rem] !px-3', on && '!border-accent !bg-accent-soft !text-accent-ink')}>
                      {dayName(day)}
                    </Button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-sm text-ink-faint">{t('field.daysHint')}</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field
                label={t('field.hoursFrom')}
                error={errorText('hoursFrom')}
                hint={form.hoursFrom && form.hoursTo && form.hoursFrom > form.hoursTo ? t('field.overnight') : t('field.hoursHint')}
                required={form.kind === 'happy_hour'}
              >
                <Input type="time" value={form.hoursFrom} onChange={(e) => setHours('hoursFrom', e.target.value)} />
              </Field>
              <Field label={t('field.hoursTo')} required={form.kind === 'happy_hour'}>
                <Input type="time" value={form.hoursTo} onChange={(e) => setHours('hoursTo', e.target.value)} />
              </Field>
            </div>
          </Step>

          <Step title={t('step.limits')}>
            <div className="grid grid-cols-2 gap-4">
              <Field label={t('field.minPurchase')} hint={t('field.minPurchaseHint')} error={errorText('minPurchase')}>
                <Input value={form.minPurchase} inputMode="decimal" onChange={(e) => set('minPurchase', e.target.value)} />
              </Field>
              <Field label={t('field.maxUses')} hint={t('field.maxUsesHint', { count: promotion?.times_used ?? 0 })} error={errorText('maxUses')}>
                <Input value={form.maxUses} inputMode="numeric" onChange={(e) => set('maxUses', e.target.value)} />
              </Field>
            </div>
            <Field label={t('field.priority')} hint={t('field.priorityHint')}>
              <Select value={form.priority} onChange={(e) => set('priority', Number(e.target.value))}>
                {(PRIORITIES.includes(initial.priority) ? PRIORITIES : [...PRIORITIES, initial.priority]).map((level) => (
                  <option key={level} value={level}>{PRIORITIES.includes(level) ? t(`priority.${level}`) : t('priority.other', { level })}</option>
                ))}
              </Select>
            </Field>
          </Step>
        </div>

        <aside className="sticky top-0 rounded-lg bg-surface-sunken p-4" aria-live="polite">
          <h3 className="text-sm font-medium text-ink-muted">{t('preview.title')}</h3>
          {ready ? (
            <>
              <p className="mt-1.5 text-base font-medium text-ink">{describe(t, draft, products)}</p>
              {example && (
                <div className="mt-3 border-t border-line-strong pt-3 text-sm text-ink">
                  <p className="text-ink-muted">{example.lines.map((l) => t('preview.line', { quantity: l.quantity, name: l.name })).join(' + ')}</p>
                  <p className="mt-1 tabular-nums">{t('preview.becomes', { before: money(example.before), after: money(example.after) })}</p>
                </div>
              )}
              {status !== 'running' && <p className="mt-3 text-sm text-ink-muted">{t(`preview.status.${status}`)}</p>}
            </>
          ) : (
            <p className="mt-1.5 text-sm text-ink-muted">{t('preview.empty')}</p>
          )}
        </aside>
      </div>
    </Modal>
  );
};
