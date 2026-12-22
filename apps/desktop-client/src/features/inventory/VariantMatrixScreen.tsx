import React, { useState } from 'react';
import clsx from 'clsx';
import { Eye, EyeOff, Layers, Plus, SearchX, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CodeTakenError, LocationService, VariantService, db, logActivity, signedInPerson, useAuthStore, useSettingsStore } from '@pulse/core-logic';
import type { AttributeDefinition, Product, ProductVariant, VariantChange } from '@pulse/core-logic';
import { Badge, Button, EmptyState, IconButton, Input, Page, Panel, SearchInput, Select, SkeletonRows, Switch } from '../../components/ui';
import { money, parseAmount } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { mayLeave, useUnsavedChanges } from '../../lib/unsaved';
import { amountText, parseQuantity, quantityText } from './products/catalog';

export function VariantMatrixScreen({ onNavigate, params }: Partial<ScreenProps>) {
  const { t } = useTranslation('products');
  const [selectedId, setSelectedId] = useState(params?.id ?? '');
  const [query, setQuery] = useState('');

  const data = useLiveQuery(async () => {
    const [products, variants] = await Promise.all([
      db.products.filter((p) => !p._deleted).toArray(),
      db.product_variants.filter((v) => !v._deleted).toArray(),
    ]);
    const counts = new Map<string, number>();
    for (const v of variants) if (v.is_active) counts.set(v.product_id, (counts.get(v.product_id) ?? 0) + 1);
    // Products that already have variants are the ones people come back to
    products.sort((a, b) => Number(counts.has(b.id)) - Number(counts.has(a.id)) || a.name.localeCompare(b.name));
    return { products, counts };
  });

  const needle = query.trim().toLowerCase();
  const list = (data?.products ?? []).filter((p) => !needle || [p.name, p.barcode, p.sku].some((s) => s?.toLowerCase().includes(needle)));
  const selected = data?.products.find((p) => p.id === selectedId);

  const select = async (id: string) => {
    if (id !== selectedId && (await mayLeave())) setSelectedId(id);
  };

  if (data && data.products.length === 0) {
    return (
      <Page title={t('variants.title')}>
        <EmptyState
          icon={Layers}
          title={t('variants.noProductsTitle')}
          hint={t('variants.noProductsHint')}
          action={onNavigate && <Button variant="primary" icon={Plus} onClick={() => onNavigate('inventory', { new: '1' })}>{t('add')}</Button>}
        />
      </Page>
    );
  }

  return (
    <Page title={t('variants.title')} width="full">
      <div className="flex h-full min-h-0 gap-4">
        <aside className="flex w-48 shrink-0 xl:w-64 flex-col overflow-hidden rounded-xl border border-line bg-surface" aria-label={t('variants.products')}>
          <div className="border-b border-line p-3">
            <SearchInput value={query} onChange={setQuery} placeholder={t('variants.search')} autoFocus />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {!data && <SkeletonRows />}
            {data && list.length === 0 && (
              <EmptyState icon={SearchX} title={t('noMatch.title')} action={<Button size="sm" onClick={() => setQuery('')}>{t('noMatch.clear')}</Button>} />
            )}
            {list.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-current={p.id === selectedId || undefined}
                onClick={() => void select(p.id)}
                className={clsx(
                  'flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-left text-sm transition-colors',
                  p.id === selectedId ? 'bg-accent-soft font-medium text-accent-ink' : 'text-ink hover:bg-surface-sunken',
                )}
              >
                <span className="min-w-0">{p.name}</span>
                {data?.counts.has(p.id) && <span className="shrink-0 tabular-nums text-ink-faint" title={t('variantCount', { count: data.counts.get(p.id) })}>{data.counts.get(p.id)}</span>}
              </button>
            ))}
          </div>
        </aside>

        <div className="min-w-0 flex-1 overflow-y-auto">
          {selected ? (
            <Variants key={selected.id} product={selected} />
          ) : (
            <div className="rounded-xl border border-line bg-surface">
              <EmptyState icon={Layers} title={t('variants.introTitle')} hint={t('variants.introHint')} />
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}

interface Draft {
  sku?: string;
  barcode?: string;
  cost?: string;
  price?: string;
  stock?: string;
  min?: string;
  active?: boolean;
}

type Figure = 'price' | 'cost' | 'min';

/** The fields as they are stored, in the form they have in the table */
const stored = (v: ProductVariant): Required<Draft> => ({
  sku: v.sku ?? '',
  barcode: v.barcode ?? '',
  cost: amountText(v.cost_price),
  price: amountText(v.sale_price),
  stock: quantityText(v.stock_quantity),
  min: quantityText(v.min_stock_level),
  active: v.is_active,
});

interface SharesProps {
  /** Names of the variants that can receive stock */
  targets: string[];
  /** How much there is to hand out */
  pool: number;
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
}

const sharesOf = (targets: string[], values: Record<string, string>) => {
  const shares = targets.map((variant) => ({ variant, quantity: values[variant]?.trim() ? parseQuantity(values[variant]) : 0 }));
  const invalid = shares.some((s) => Number.isNaN(s.quantity));
  const total = Math.round(shares.reduce((sum, s) => sum + (Number.isNaN(s.quantity) ? 0 : s.quantity), 0) * 1000) / 1000;
  return { shares: shares.filter((s) => s.quantity > 0), total, invalid };
};

/** One quantity per variant, with what is left over */
const StockShares: React.FC<SharesProps> = ({ targets, pool, values, onChange }) => {
  const { t } = useTranslation('products');
  const { total, invalid } = sharesOf(targets, values);
  const left = Math.round((pool - total) * 1000) / 1000;
  return (
    <div>
      <ul className="grid max-h-56 grid-cols-[repeat(auto-fill,minmax(13rem,14rem))] gap-x-8 gap-y-2 overflow-y-auto p-0.5">
        {targets.map((name) => (
          <li key={name} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
            <Input
              value={values[name] ?? ''}
              onChange={(e) => onChange({ ...values, [name]: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
              aria-label={t('variants.shareFor', { name })}
              aria-invalid={values[name]?.trim() && Number.isNaN(parseQuantity(values[name])) ? true : undefined}
              inputMode="decimal"
              autoComplete="off"
              className="!w-20 text-right"
            />
            <Button size="sm" aria-label={t('variants.allTo', { name })} onClick={() => onChange({ [name]: quantityText(pool) })}>{t('variants.all')}</Button>
          </li>
        ))}
      </ul>
      <p className={clsx('mt-2 text-sm', invalid || left < 0 ? 'text-bad' : 'text-ink-muted')} aria-live="polite">
        {invalid
          ? t('form.quantityInvalid')
          : left < 0
            ? t('variants.tooMany', { quantity: quantityText(pool) })
            : left > 0
              ? t('variants.left', { quantity: quantityText(left) })
              : t('variants.allHandedOut')}
      </p>
    </div>
  );
};

const Variants: React.FC<{ product: Product }> = ({ product }) => {
  const { t } = useTranslation('products');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canAdjust = useAuthStore((s) => s.hasPermission)('inventory.adjust');

  const saved = useLiveQuery(async () => {
    const [attributes, variants] = await Promise.all([
      VariantService.getProductAttributes(product.id),
      db.product_variants.where('product_id').equals(product.id).filter((v) => !v._deleted).toArray(),
    ]);
    return {
      attributes: attributes.map((a): AttributeDefinition => ({ name: a.attribute_name, values: a.attribute_values })),
      // On sale first, then the order the values were typed in: S, M, L rather than the order of creation
      variants: variants.sort((a, b) => {
        if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
        for (const { attribute_name: name, attribute_values: values } of attributes) {
          const difference = values.indexOf(a.attributes[name]) - values.indexOf(b.attributes[name]);
          if (difference !== 0) return difference;
        }
        return a.name.localeCompare(b.name);
      }),
    };
  }, [product.id]);

  const [edited, setEdited] = useState<AttributeDefinition[] | null>(null);
  const [fresh, setFresh] = useState({ name: '', values: '' });
  const [values, setValues] = useState<Record<number, string>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [bulk, setBulk] = useState('');
  const [figure, setFigure] = useState<Figure>('price');
  const [shareValues, setShareValues] = useState<Record<string, string>>({});
  const [switchOff, setSwitchOff] = useState(true);
  const [busy, setBusy] = useState(false);

  const attributes = edited ?? saved?.attributes ?? [];
  const attributesChanged = edited !== null && JSON.stringify(edited) !== JSON.stringify(saved?.attributes);
  const changedIds = Object.keys(drafts);
  useUnsavedChanges(attributesChanged || changedIds.length > 0);

  if (!saved) return <SkeletonRows />;
  const { variants } = saved;

  const split = (text: string) => text.split(/[,;]/).map((v) => v.trim()).filter(Boolean);

  const addValues = (index: number) => {
    const added = split(values[index] ?? '');
    if (added.length === 0) return;
    setEdited(VariantService.cleanAttributes(attributes.map((a, i) => (i === index ? { ...a, values: [...a.values, ...added] } : a))));
    setValues((v) => ({ ...v, [index]: '' }));
  };

  const addAttribute = () => {
    if (!fresh.name.trim() || split(fresh.values).length === 0) return;
    setEdited(VariantService.cleanAttributes([...attributes, { name: fresh.name, values: split(fresh.values) }]));
    setFresh({ name: '', values: '' });
  };

  const onEnter = (action: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    action();
  };

  // What is still typed in the "new option" row counts too, so nobody has to press Add first
  const pending = fresh.name.trim() && split(fresh.values).length > 0
    ? VariantService.cleanAttributes([...attributes, { name: fresh.name, values: split(fresh.values) }])
    : attributes;
  const optionsEdited = attributesChanged || pending !== attributes;
  const missing = VariantService.missingCombinations(pending, variants);
  const returning = VariantService.returningVariants(saved.attributes, pending, variants);
  const stale = optionsEdited || saved.attributes.length > 0 ? VariantService.staleVariants(pending, variants) : [];
  const switchingOff = switchOff ? stale : [];
  const actionable = optionsEdited || missing.length > 0 || returning.length > 0 || switchingOff.length > 0;

  const onSale = variants.filter((v) => v.is_active);
  const unassigned = VariantService.unassignedStock(product, variants);
  // Before the first variant the product's stock is simply its stock; it becomes unassigned by creating them
  const pool = Math.round((unassigned + switchingOff.reduce((sum, v) => sum + Math.max(v.stock_quantity, 0), 0)) * 1000) / 1000;
  const targets = actionable
    ? [
      ...onSale.filter((v) => !switchingOff.includes(v)).map((v) => v.name),
      ...returning.map((v) => v.name),
      ...missing.map((combination) => Object.values(combination).join(' / ')),
    ]
    : onSale.map((v) => v.name);
  const sharing = sharesOf(targets, shareValues);
  const sharesBad = canAdjust && pool > 0 && (sharing.invalid || sharing.total > pool);

  const stockBy = async () => {
    const tillLocation = useSettingsStore.getState().locationId || (await LocationService.getOrCreateDefaultLocation(workspaceId)).id;
    return { userId: signedInPerson()?.id, locationId: tillLocation, note: t('variants.moveNote') };
  };

  const logMoved = async (quantity: number) => {
    if (quantity > 0) await logActivity('stock_adjust', 'product', t('log.stockMoved', { name: product.name, quantity: quantityText(quantity) }), product.id);
  };

  const generate = async () => {
    setBusy(true);
    try {
      const shares = canAdjust && pool > 0 ? sharing.shares : [];
      const created = await VariantService.saveAttributes(
        { ...product, workspace_id: product.workspace_id || workspaceId },
        pending,
        { switchOff: switchingOff.map((v) => v.id), shares, by: await stockBy() },
      );
      if (created.length > 0) {
        await logActivity('create', 'variant', t('log.variantsCreated', { name: product.name, count: created.length }), product.id);
      }
      if (switchingOff.length > 0) {
        await logActivity('update', 'variant', t('log.variantsOff', { name: product.name, count: switchingOff.length }), product.id);
      }
      await logMoved(shares.length > 0 ? sharing.total : 0);
      toast.success(created.length > 0 ? t('variants.created', { name: product.name, count: created.length }) : t('variants.optionsSaved', { name: product.name }));
      setEdited(null);
      setFresh({ name: '', values: '' });
      setShareValues({});
      setSwitchOff(true);
    } catch (error) {
      console.error('Variants were not created:', error);
      toast.error(t('variants.createFailed', { name: product.name }));
    } finally {
      setBusy(false);
    }
  };

  const moveStock = async () => {
    setBusy(true);
    try {
      await VariantService.moveStock(product.id, sharing.shares, await stockBy());
      await logMoved(sharing.total);
      toast.success(t('variants.moved', { name: product.name, quantity: quantityText(sharing.total) }));
      setShareValues({});
    } catch (error) {
      console.error('Stock was not moved:', error);
      toast.error(t('stock.failed', { name: product.name }));
    } finally {
      setBusy(false);
    }
  };

  const valueOf = <K extends keyof Draft>(v: ProductVariant, key: K): Required<Draft>[K] =>
    (drafts[v.id]?.[key] as Required<Draft>[K] | undefined) ?? stored(v)[key];

  const edit = <K extends keyof Draft>(v: ProductVariant, key: K, value: Required<Draft>[K]) => {
    setDrafts((all) => {
      const draft: Draft = { ...all[v.id], [key]: value };
      if (value === stored(v)[key]) delete draft[key];
      const next = { ...all, [v.id]: draft };
      if (Object.keys(draft).length === 0) delete next[v.id];
      return next;
    });
    setErrors(({ [`${v.id}.${key}`]: _cleared, ...rest }) => rest);
  };

  const bulkValue = figure === 'min' ? parseQuantity(bulk) : parseAmount(bulk);
  const applyBulk = () => {
    if (Number.isNaN(bulkValue)) return;
    const text = figure === 'min' ? quantityText(bulkValue) : amountText(bulkValue);
    variants.filter((v) => valueOf(v, 'active')).forEach((v) => edit(v, figure, text));
    setBulk('');
  };

  const discard = () => { setDrafts({}); setErrors({}); };

  const save = async () => {
    const found: Record<string, string> = {};
    const changes: VariantChange[] = [];
    for (const id of changedIds) {
      const draft = drafts[id];
      const change: VariantChange = { id, sku: draft.sku, barcode: draft.barcode, is_active: draft.active };
      if (draft.price !== undefined) {
        change.sale_price = parseAmount(draft.price);
        if (Number.isNaN(change.sale_price)) found[`${id}.price`] = t('form.amountInvalid');
      }
      if (draft.cost !== undefined) {
        change.cost_price = draft.cost.trim() ? parseAmount(draft.cost) : 0;
        if (Number.isNaN(change.cost_price)) found[`${id}.cost`] = t('form.amountInvalid');
      }
      if (draft.stock !== undefined) {
        change.stock_quantity = parseQuantity(draft.stock);
        if (Number.isNaN(change.stock_quantity)) found[`${id}.stock`] = t('form.quantityInvalid');
      }
      if (draft.min !== undefined) {
        change.min_stock_level = parseQuantity(draft.min);
        if (Number.isNaN(change.min_stock_level)) found[`${id}.min`] = t('form.quantityInvalid');
      }
      changes.push(JSON.parse(JSON.stringify(change)) as VariantChange); // drops the fields nobody touched
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      await VariantService.saveVariants(product.id, changes, await stockBy());
      await logActivity('update', 'variant', t('log.variantsSaved', { name: product.name, count: changes.length }), product.id);
      toast.success(t('variants.saved', { name: product.name, count: changes.length }));
      discard();
    } catch (error) {
      if (error instanceof CodeTakenError) {
        setErrors({ [`${error.variantId}.${error.field}`]: t(`form.${error.field}Taken`, { name: error.owner }) });
      } else {
        console.error('Variants were not saved:', error);
        toast.error(t('variants.saveFailed', { name: product.name }));
      }
    } finally {
      setBusy(false);
    }
  };

  const cell = (v: ProductVariant, key: 'sku' | 'barcode' | Figure | 'stock', label: string, className: string, disabled = false) => (
    <td className="px-1 py-1.5 align-top">
      <Input
        value={valueOf(v, key)}
        onChange={(e) => edit(v, key, e.target.value)}
        onKeyDown={onEnter(() => { if (changedIds.length > 0) void save(); })}
        aria-label={`${label}, ${v.name}`}
        aria-invalid={errors[`${v.id}.${key}`] ? true : undefined}
        inputMode={key === 'sku' || key === 'barcode' ? undefined : 'decimal'}
        autoComplete="off"
        disabled={disabled}
        className={clsx('!px-2', className)}
      />
      {errors[`${v.id}.${key}`] && <p className="mt-1 text-xs text-bad" role="alert">{errors[`${v.id}.${key}`]}</p>}
    </td>
  );

  return (
    <div className="space-y-4">
      <Panel title={product.name} description={t('variants.base', { price: money(VariantService.newVariantDefaults(product, variants).sale_price) })}>
        <div className="space-y-3">
          {attributes.map((attribute, index) => (
            <div key={attribute.name} className="flex flex-wrap items-center gap-2">
              <span className="w-24 shrink-0 text-sm font-medium">{attribute.name}</span>
              {attribute.values.map((value) => (
                <span key={value} className="inline-flex h-8 items-center gap-0.5 rounded-lg bg-surface-sunken pl-3 pr-0.5 text-sm">
                  {value}
                  <IconButton
                    size="sm"
                    icon={X}
                    className="!h-7 !w-7"
                    label={t('variants.removeValue', { value, name: attribute.name })}
                    onClick={() => setEdited(VariantService.cleanAttributes(attributes.map((a, i) => (i === index ? { ...a, values: a.values.filter((x) => x !== value) } : a))))}
                  />
                </span>
              ))}
              <Input
                value={values[index] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [index]: e.target.value }))}
                onKeyDown={onEnter(() => addValues(index))}
                onBlur={() => addValues(index)}
                placeholder={t('variants.addValue')}
                aria-label={t('variants.addValueTo', { name: attribute.name })}
                className="!h-8 !w-36"
              />
            </div>
          ))}

          <div className="flex flex-wrap items-end gap-2">
            <label className="w-40 text-sm font-medium">
              <span className="mb-1.5 block">{t('variants.optionName')}</span>
              <Input value={fresh.name} onChange={(e) => setFresh((f) => ({ ...f, name: e.target.value }))} onKeyDown={onEnter(addAttribute)} placeholder={t('variants.optionNameExample')} />
            </label>
            <label className="min-w-[12rem] flex-1 text-sm font-medium">
              <span className="mb-1.5 block">{t('variants.optionValues')}</span>
              <Input value={fresh.values} onChange={(e) => setFresh((f) => ({ ...f, values: e.target.value }))} onKeyDown={onEnter(addAttribute)} placeholder={t('variants.optionValuesExample')} />
            </label>
            <Button icon={Plus} disabled={!fresh.name.trim() || split(fresh.values).length === 0} onClick={addAttribute}>{t('variants.addOption')}</Button>
          </div>

          {(actionable || stale.length > 0) && (
            <div className="space-y-3 border-t border-line pt-3">
              {stale.length > 0 && (
                <Switch
                  label={t('variants.switchOffStale', { count: stale.length })}
                  hint={stale.map((v) => (v.stock_quantity > 0 ? t('variants.withStock', { name: v.name, quantity: quantityText(v.stock_quantity) }) : v.name)).join(', ')}
                  checked={switchOff}
                  onChange={setSwitchOff}
                />
              )}
              {returning.length > 0 && (
                <p className="text-sm text-ink-muted">{t('variants.returning', { names: returning.map((v) => v.name).join(', ') })}</p>
              )}
              {missing.length > 0 && (
                <div>
                  <p className="text-sm text-ink-muted" aria-live="polite">{t('variants.preview', { count: missing.length })}</p>
                  {!(canAdjust && pool > 0) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {missing.slice(0, 24).map((combination) => {
                        const label = Object.values(combination).join(' / ');
                        return <Badge key={label}>{label}</Badge>;
                      })}
                      {missing.length > 24 && <Badge>{t('variants.more', { count: missing.length - 24 })}</Badge>}
                    </div>
                  )}
                </div>
              )}
              {pool > 0 && targets.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-medium text-ink">{t('variants.splitTitle', { quantity: quantityText(pool) })}</p>
                  <p className="text-sm text-ink-muted">{t(canAdjust ? 'variants.splitHint' : 'variants.splitNotAllowed')}</p>
                  {canAdjust && <StockShares targets={targets} pool={pool} values={shareValues} onChange={setShareValues} />}
                </div>
              )}
              {pool > 0 && targets.length === 0 && <p className="text-sm text-ink-muted">{t('variants.backToProduct', { quantity: quantityText(pool) })}</p>}
              <div className="flex flex-wrap items-center justify-end gap-3">
                {changedIds.length > 0 && <p className="mr-auto text-sm text-ink-faint">{t('variants.saveFirst')}</p>}
                {missing.length === 0 && !optionsEdited && returning.length === 0 && <p className="mr-auto text-sm text-ink-faint">{t('variants.nothingNew')}</p>}
                <Button
                  variant={changedIds.length > 0 ? 'secondary' : 'primary'}
                  loading={busy}
                  disabled={!actionable || changedIds.length > 0 || sharesBad}
                  onClick={() => void generate()}
                >
                  {missing.length > 0 ? t('variants.create', { count: missing.length }) : t('variants.saveOptions')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Panel>

      {!actionable && pool > 0 && onSale.length > 0 && (
        <Panel title={t('variants.splitTitle', { quantity: quantityText(pool) })} description={t(canAdjust ? 'variants.splitHint' : 'variants.splitNotAllowed')}>
          {canAdjust && (
            <div className="space-y-3">
              <StockShares targets={targets} pool={pool} values={shareValues} onChange={setShareValues} />
              <div className="flex justify-end">
                <Button loading={busy} disabled={sharesBad || sharing.total === 0 || changedIds.length > 0} onClick={() => void moveStock()}>{t('variants.move')}</Button>
              </div>
            </div>
          )}
        </Panel>
      )}

      {variants.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface">
          <EmptyState icon={Layers} title={t('variants.emptyTitle')} hint={t('variants.emptyHint')} />
        </div>
      ) : (
        <Panel
          title={t('variants.list')}
          flush
          actions={
            <>
              <Select value={figure} onChange={(e) => setFigure(e.target.value as Figure)} aria-label={t('variants.bulkField')} className="!h-8 !w-36 !py-0">
                <option value="price">{t('col.price')}</option>
                <option value="cost">{t('col.cost')}</option>
                <option value="min">{t('variants.min')}</option>
              </Select>
              <Input
                value={bulk}
                onChange={(e) => setBulk(e.target.value)}
                onKeyDown={onEnter(applyBulk)}
                placeholder={t('variants.bulkValue')}
                aria-label={t('variants.bulkValue')}
                inputMode="decimal"
                className="!h-8 !w-32 text-right"
              />
              <Button size="sm" disabled={Number.isNaN(bulkValue)} onClick={applyBulk}>{t('variants.bulkApply')}</Button>
            </>
          }
        >
          <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-line text-ink-muted">
                <th scope="col" className="h-10 pl-3 pr-1 text-left font-medium">{t('variants.variant')}</th>
                <th scope="col" className="px-1 text-left font-medium">{t('form.sku')}</th>
                <th scope="col" className="px-1 text-left font-medium">{t('col.barcode')}</th>
                <th scope="col" className="px-1 text-right font-medium">{t('col.cost')}</th>
                <th scope="col" className="px-1 text-right font-medium">{t('col.price')}</th>
                <th scope="col" className="px-1 text-right font-medium">{t('col.stock')}</th>
                <th scope="col" className="px-1 text-right font-medium" title={t('form.minStock')}>{t('variants.min')}</th>
                <th scope="col" className="w-0 px-2"><span className="sr-only">{t('variants.activeColumn')}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {variants.map((v) => {
                const active = valueOf(v, 'active');
                return (
                  <tr key={v.id} className={clsx(drafts[v.id] && 'bg-accent-soft/40')}>
                    <th scope="row" className="h-12 py-2 pl-3 pr-1 text-left font-medium">
                      <span className={clsx('block whitespace-nowrap', !active && 'text-ink-faint')}>{v.name}</span>
                      {!active && <Badge>{t('variants.off')}</Badge>}
                      {v.is_active && (v.stock_quantity <= 0
                        ? <Badge tone="bad">{t('badge.out')}</Badge>
                        : v.stock_quantity <= v.min_stock_level && <Badge tone="warn">{t('badge.low')}</Badge>)}
                    </th>
                    {cell(v, 'sku', t('form.sku'), 'font-mono', !active)}
                    {cell(v, 'barcode', t('col.barcode'), 'font-mono min-w-[8rem]', !active)}
                    {cell(v, 'cost', t('col.cost'), '!w-20 ml-auto block text-right', !active)}
                    {cell(v, 'price', t('col.price'), '!w-20 ml-auto block text-right', !active)}
                    {cell(v, 'stock', t('col.stock'), '!w-16 ml-auto block text-right', !active || !canAdjust)}
                    {cell(v, 'min', t('form.minStock'), '!w-14 ml-auto block text-right', !active)}
                    <td className="pl-1 pr-2 py-1.5 align-top">
                      <IconButton
                        icon={active ? EyeOff : Eye}
                        label={t(active ? 'variants.turnOff' : 'variants.turnOn', { name: v.name })}
                        onClick={() => edit(v, 'active', !active)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </Panel>
      )}

      {changedIds.length > 0 && (
        <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-line-strong bg-surface px-4 py-3 shadow-raised">
          <p className="mr-auto text-sm text-ink-muted">{t('variants.unsaved', { count: changedIds.length })}</p>
          <Button onClick={discard} disabled={busy}>{t('variants.discard')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>{t('variants.save')}</Button>
        </div>
      )}
    </div>
  );
};
