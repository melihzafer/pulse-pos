import React, { useEffect, useRef, useState } from 'react';
import { History, PackagePlus, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CodeTakenError, LocationService, VariantService, logActivity, signedInPerson, useAuthStore, useSettingsStore } from '@pulse/core-logic';
import { Button, Field, IconButton, Input, Modal, Switch, confirm } from '../../components/ui';
import { formatPercent, money, parseAmount } from '../../lib/format';
import {
  amountText, isAmount, marginPercent, parseQuantity, quantityText, rangeText, saveProduct, type ExtraBarcode, type ProductRow,
} from './products/catalog';

interface ProductModalProps {
  /** Missing for a new product */
  row?: ProductRow;
  initialBarcode?: string;
  onClose: () => void;
  onAdjust?: () => void;
  onVariants: () => void;
}

type FieldName = 'name' | 'barcode' | 'sku' | 'cost' | 'price' | 'opening' | 'minStock' | 'extra' | 'multiplier';

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <fieldset className="grid gap-x-5 gap-y-2 border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[6.5rem_1fr]">
    <legend className="sr-only">{title}</legend>
    <h3 className="text-sm font-semibold text-ink" aria-hidden>{title}</h3>
    <div className="min-w-0 space-y-3">{children}</div>
  </fieldset>
);

export const ProductModal: React.FC<ProductModalProps> = ({ row, initialBarcode = '', onClose, onAdjust, onVariants }) => {
  const { t } = useTranslation('products');
  const product = row?.product;
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const canSeeCost = hasPermission('inventory.edit') || !product;
  const canSetStock = hasPermission('inventory.adjust');
  // The register charges the variants' figures, so they are only edited there
  const hasVariants = Boolean(row?.variants.length);

  const [initial] = useState(() => ({
    name: product?.name ?? '',
    barcode: product?.barcode ?? initialBarcode,
    sku: product?.sku ?? '',
    cost: product?.cost_price ? amountText(product.cost_price) : '',
    price: product ? amountText(product.sale_price) : '',
    opening: '',
    minStock: quantityText(product?.min_stock_level ?? 5),
    favourite: product?.is_quick_key ?? false,
    age: product?.age_restricted ?? false,
    extras: (row?.extraBarcodes ?? []).map(({ id, barcode, multiplier }): ExtraBarcode => ({ id, barcode, multiplier })),
  }));
  const [form, setForm] = useState(initial);
  const [pack, setPack] = useState({ barcode: '', multiplier: '' });
  const [target, setTarget] = useState('');
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [saving, setSaving] = useState(false);
  const fields = useRef<Partial<Record<FieldName, HTMLInputElement | null>>>({});

  const dirty = JSON.stringify(form) !== JSON.stringify(initial) || pack.barcode.trim() !== '';

  const costTyped = useRef(false);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    if (key === 'cost') costTyped.current = true;
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const cost = parseAmount(form.cost);
  const price = parseAmount(form.price);
  const margin = marginPercent(cost, price);
  const wanted = parseAmount(target);
  const fromMargin = cost > 0 && wanted < 100 ? Math.round((cost / (1 - wanted / 100)) * 100) / 100 : undefined;

  const takenText = (error: CodeTakenError) => t(`form.${error.field}Taken`, { name: error.owner });

  /** Says at once that a scanned barcode already belongs to something else */
  const checkBarcode = async () => {
    const owner = await VariantService.findCodeOwner('barcode', form.barcode, { productId: product?.id });
    if (owner) setErrors((e) => ({ ...e, barcode: t('form.barcodeTaken', { name: owner }) }));
  };

  // A barcode handed over from a search is checked like a scanned one
  useEffect(() => { if (initialBarcode) void checkBarcode(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Returns the multi-pack list including what is still in the two input fields, or undefined when that is invalid */
  const withPendingPack = (): ExtraBarcode[] | undefined => {
    const barcode = pack.barcode.trim();
    if (!barcode) return form.extras;
    const multiplier = parseQuantity(pack.multiplier);
    if (!(multiplier > 0)) {
      setErrors((e) => ({ ...e, multiplier: t('form.multiplierInvalid') }));
      fields.current.multiplier?.focus();
      return undefined;
    }
    if (barcode === form.barcode.trim() || form.extras.some((x) => x.barcode === barcode)) {
      setErrors((e) => ({ ...e, extra: t('form.barcodeRepeated') }));
      fields.current.extra?.focus();
      return undefined;
    }
    return [...form.extras, { barcode, multiplier }];
  };

  const addPack = async () => {
    const extras = withPendingPack();
    if (!extras || extras === form.extras) return;
    const owner = await VariantService.findCodeOwner('barcode', pack.barcode, { productId: product?.id });
    if (owner) {
      setErrors((e) => ({ ...e, extra: t('form.barcodeTaken', { name: owner }) }));
      return;
    }
    set('extras', extras);
    setPack({ barcode: '', multiplier: '' });
    setErrors((e) => ({ ...e, extra: undefined, multiplier: undefined }));
    fields.current.extra?.focus();
  };

  /** Closing or leaving for another screen asks first when something was typed */
  const leave = async (then: () => void) => {
    if (dirty && !(await confirm({ title: t('form.discardTitle'), message: t('form.discardMessage'), confirmLabel: t('form.discard'), danger: true }))) return;
    then();
  };
  const close = () => leave(onClose);

  const submit = async () => {
    if (saving) return;
    const found: Partial<Record<FieldName, string>> = {};
    if (!form.name.trim()) found.name = t('form.nameRequired');
    if (!hasVariants && form.cost.trim() && !isAmount(form.cost)) found.cost = t('form.amountInvalid');
    if (!hasVariants && !isAmount(form.price)) found.price = t(form.price.trim() ? 'form.amountInvalid' : 'form.priceRequired');
    if (form.opening.trim() && Number.isNaN(parseQuantity(form.opening))) found.opening = t('form.quantityInvalid');
    if (!hasVariants && Number.isNaN(parseQuantity(form.minStock))) found.minStock = t('form.quantityInvalid');
    setErrors(found);
    const first = (Object.keys(found) as FieldName[])[0];
    if (first) {
      fields.current[first]?.focus();
      return;
    }
    const extras = withPendingPack();
    if (!extras) return;

    const draft = {
      name: form.name.trim(),
      barcode: form.barcode.trim(),
      sku: form.sku.trim(),
      // An untouched field keeps the stored cost, which can be finer than the two decimals shown
      cost_price: product && (hasVariants || !costTyped.current) ? product.cost_price : form.cost.trim() ? cost : 0,
      sale_price: hasVariants && product ? product.sale_price : price,
      min_stock_level: hasVariants && product ? product.min_stock_level : parseQuantity(form.minStock),
      is_quick_key: form.favourite,
      age_restricted: form.age,
    };
    setSaving(true);
    try {
      const tillLocation = useSettingsStore.getState().locationId || (await LocationService.getOrCreateDefaultLocation(workspaceId)).id;
      const id = await saveProduct(draft, extras, {
        id: product?.id,
        workspaceId,
        openingStock: form.opening.trim() ? parseQuantity(form.opening) : 0,
        openingNote: t('form.openingNote'),
        userId: signedInPerson()?.id,
        locationId: tillLocation,
      });
      const details = !product
        ? t('log.created', { name: draft.name, price: money(draft.sale_price) })
        : product.sale_price !== draft.sale_price
          ? t('log.repriced', { name: draft.name, from: money(product.sale_price), to: money(draft.sale_price) })
          : t('log.updated', { name: draft.name });
      await logActivity(product ? 'update' : 'create', 'product', details, id);
      toast.success(t('form.saved', { name: draft.name }));
      onClose();
    } catch (error) {
      if (error instanceof CodeTakenError) {
        const field: FieldName = error.field === 'sku' ? 'sku' : error.code === draft.barcode ? 'barcode' : 'extra';
        setErrors({ [field]: takenText(error) });
        fields.current[field]?.focus();
      } else {
        console.error('Product was not saved:', error);
        toast.error(t('form.saveFailed', { name: draft.name }));
      }
      setSaving(false);
    }
  };

  const textInput = (name: Exclude<FieldName, 'extra' | 'multiplier'>) => ({
    ref: (el: HTMLInputElement | null) => { fields.current[name] = el; },
    value: form[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(name, e.target.value),
    autoComplete: 'off',
  });

  const onEnter = (action: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    action();
  };

  return (
    <Modal
      open
      size="lg"
      title={product ? t('form.editTitle', { name: initial.name }) : t('form.addTitle')}
      onClose={() => void close()}
      onSubmit={() => void submit()}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={() => void close()} disabled={saving}>{t('form.cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving}>{product ? t('form.save') : t('add')}</Button>
        </>
      }
    >
      <Section title={t('form.basics')}>
        <Field label={t('form.name')} error={errors.name} required>
          <Input {...textInput('name')} data-autofocus />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('form.barcode')} error={errors.barcode}>
            <Input
              {...textInput('barcode')}
              className="font-mono"
              // A scanner ends with Enter: move on instead of saving a half-filled product
              onKeyDown={onEnter(() => fields.current.sku?.focus())}
              onBlur={() => void checkBarcode()}
            />
          </Field>
          <Field label={t('form.sku')} error={errors.sku}>
            <Input {...textInput('sku')} className="font-mono" />
          </Field>
        </div>
      </Section>

      <Section title={t('form.priceSection')}>
        {hasVariants && row ? (
          <>
            <dl className="grid grid-cols-3 gap-4 text-sm">
              {([
                canSeeCost && [t('form.cost'), rangeText(row.cost, money)],
                [t('form.price'), rangeText(row.price, money)],
                canSeeCost && [t('col.margin'), row.margin ? rangeText(row.margin, formatPercent) : '–'],
              ]).map((entry) => entry && (
                <div key={entry[0]}>
                  <dt className="text-ink-muted">{entry[0]}</dt>
                  <dd className="mt-0.5 text-base font-semibold tabular-nums">{entry[1]}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink-faint">{t('form.variantPrices')}</p>
              <Button size="sm" onClick={() => void leave(onVariants)}>{t('form.openVariants', { count: row.variants.length })}</Button>
            </div>
          </>
        ) : (<>
        <div className="grid grid-cols-2 gap-4">
          {canSeeCost && (
            <Field label={t('form.cost')} error={errors.cost}>
              <Input {...textInput('cost')} inputMode="decimal" className="text-right" />
            </Field>
          )}
          <Field label={t('form.price')} error={errors.price} hint={t('form.priceHint')} required>
            <Input {...textInput('price')} inputMode="decimal" className="text-right" />
          </Field>
        </div>
        {canSeeCost && (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-sm">
            <p aria-live="polite" className={price < cost ? 'text-warn' : 'text-ink-muted'}>
              {price < cost
                ? t('form.belowCost', { amount: money(cost - price) })
                : margin === undefined
                  ? t('form.marginUnknown')
                  : t('form.margin', { percent: formatPercent(margin), amount: money(price - cost) })}
            </p>
            <div className="flex items-center gap-2">
              <label htmlFor="target-margin" className="text-ink-muted">{t('form.targetMargin')}</label>
              <Input
                id="target-margin"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                onKeyDown={onEnter(() => { if (fromMargin !== undefined) set('price', amountText(fromMargin)); })}
                inputMode="decimal"
                autoComplete="off"
                className="!w-20 text-right"
              />
              <Button size="sm" disabled={fromMargin === undefined} onClick={() => { if (fromMargin !== undefined) set('price', amountText(fromMargin)); }}>
                {fromMargin === undefined ? t('form.useMargin') : t('form.useMarginPrice', { price: money(fromMargin) })}
              </Button>
            </div>
          </div>
        )}
        </>)}
      </Section>

      <Section title={t('form.stockSection')}>
        <div className="grid grid-cols-2 gap-4">
          {!product ? (
            <Field label={t('form.opening')} error={errors.opening}>
              <Input {...textInput('opening')} inputMode="decimal" className="text-right" disabled={!canSetStock} />
            </Field>
          ) : (
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink">{t('form.current')}</p>
              <div className="flex h-10 items-center justify-between gap-3">
                <span className="text-base font-semibold tabular-nums">{quantityText(row.stock)}</span>
                {onAdjust && (
                  <Button size="sm" icon={canSetStock ? PackagePlus : History} onClick={onAdjust}>{t(canSetStock ? 'form.adjust' : 'history.title')}</Button>
                )}
              </div>
              {row.unassigned > 0 && <p className="mt-1.5 text-sm text-warn">{t('form.unassigned', { quantity: quantityText(row.unassigned) })}</p>}
            </div>
          )}
          {hasVariants ? (
            <p className="self-end pb-2 text-sm text-ink-faint">{t('form.variantMinStock')}</p>
          ) : (
            <Field label={t('form.minStock')} error={errors.minStock} hint={t('form.minStockHint')}>
              <Input {...textInput('minStock')} inputMode="decimal" className="text-right" />
            </Field>
          )}
        </div>
      </Section>

      <Section title={t('form.moreSection')}>
        <div>
          <Switch label={t('form.favourite')} hint={t('form.favouriteHint')} checked={form.favourite} onChange={(v) => set('favourite', v)} />
          <Switch label={t('form.age')} hint={t('form.ageHint')} checked={form.age} onChange={(v) => set('age', v)} />
        </div>
        <div>
          <p className="text-sm font-medium text-ink">{t('form.packs')}</p>
          <p className="mb-2 text-sm text-ink-faint">{t('form.packsHint')}</p>
          {form.extras.length > 0 && (
            <ul className="mb-3 divide-y divide-line rounded-lg border border-line">
              {form.extras.map((extra) => (
                <li key={extra.barcode} className="flex items-center gap-4 py-1 pl-3 pr-1 text-sm">
                  <span className="min-w-0 flex-1 truncate font-mono">{extra.barcode}</span>
                  <span className="tabular-nums text-ink-muted">{t('form.packUnits', { quantity: quantityText(extra.multiplier) })}</span>
                  <IconButton size="sm" tone="danger" icon={Trash2} label={t('form.removePack', { code: extra.barcode })} onClick={() => set('extras', form.extras.filter((x) => x !== extra))} />
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-start gap-3">
            <Field label={t('form.packBarcode')} error={errors.extra} className="flex-1">
              <Input
                ref={(el) => { fields.current.extra = el; }}
                value={pack.barcode}
                onChange={(e) => { setPack((p) => ({ ...p, barcode: e.target.value })); setErrors((x) => ({ ...x, extra: undefined })); }}
                onKeyDown={onEnter(() => (pack.multiplier ? void addPack() : fields.current.multiplier?.focus()))}
                autoComplete="off"
                className="font-mono"
              />
            </Field>
            <Field label={t('form.packQuantity')} error={errors.multiplier} className="w-32">
              <Input
                ref={(el) => { fields.current.multiplier = el; }}
                value={pack.multiplier}
                onChange={(e) => { setPack((p) => ({ ...p, multiplier: e.target.value })); setErrors((x) => ({ ...x, multiplier: undefined })); }}
                onKeyDown={onEnter(() => void addPack())}
                inputMode="decimal"
                autoComplete="off"
                className="text-right"
              />
            </Field>
            <Button className="mt-[1.625rem]" icon={Plus} disabled={!pack.barcode.trim()} onClick={() => void addPack()}>{t('form.addPack')}</Button>
          </div>
        </div>
      </Section>
    </Modal>
  );
};
