import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Package, Printer, Tags } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db, useSettingsStore, type Product } from '@pulse/core-logic';
import { Button, DataTable, EmptyState, Field, Input, Page, Panel, SearchInput, Segmented, Select, type Column } from '../../components/ui';
import { formatNumber, money } from '../../lib/format';
import { printPage } from '../../lib/print';
import type { ScreenProps } from '../../lib/navigation';
import { HtmlPreview } from './ReceiptPreview';
import { DEFAULT_LABEL_SETTINGS, fitLabel, LABEL_LIMITS, LABEL_PRESETS, labelCss, renderLabel, type LabelSettings } from './labelHtml';

const STORAGE_KEY = 'pulse-label-settings';
const MAX_LABELS = 2000;
const PX_PER_MM = 96 / 25.4;
const PREVIEW_HEIGHT = 190;

type Measure = keyof typeof LABEL_LIMITS;

const inRange = (value: number, key: Measure) => Number.isInteger(value) && value >= LABEL_LIMITS[key][0] && value <= LABEL_LIMITS[key][1];

function loadSettings(): LabelSettings {
  try {
    const stored: Partial<LabelSettings> = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    const settings = { ...DEFAULT_LABEL_SETTINGS, ...stored };
    // Older versions could save sizes such as 5040 mm
    for (const key of ['width', 'height', 'copies'] as const) if (!inRange(settings[key], key)) settings[key] = DEFAULT_LABEL_SETTINGS[key];
    return settings;
  } catch {
    return DEFAULT_LABEL_SETTINGS;
  }
}

export const LabelPrintingScreen: React.FC<Partial<ScreenProps>> = ({ onNavigate, params }) => {
  const { t } = useTranslation('receipts');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const dualCurrency = useSettingsStore((s) => s.enableDualCurrencyDisplay);
  const products = useLiveQuery(
    async () => (await db.products.where('workspace_id').equals(workspaceId).toArray()).filter((p) => !p._deleted).sort((a, b) => a.name.localeCompare(b.name)),
    [workspaceId]
  );

  const [search, setSearch] = useState('');
  /** Labels per product, as typed. A product with an entry is selected. */
  const [picked, setPicked] = useState<ReadonlyMap<string, string>>(() => new Map(params?.id ? [[params.id, '1']] : []));
  const [settings, setSettings] = useState(loadSettings);
  const [typed, setTyped] = useState(() => ({ width: String(settings.width), height: String(settings.height), copies: String(settings.copies) }));
  const [printing, setPrinting] = useState(false);

  const change = (updates: Partial<LabelSettings>) => {
    const next = { ...settings, ...updates };
    setSettings(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  };

  const errorOf = (key: Measure) => inRange(Number(typed[key]), key) ? undefined : t('labels.range', { min: LABEL_LIMITS[key][0], max: LABEL_LIMITS[key][1] });
  const [touched, setTouched] = useState<ReadonlySet<Measure>>(new Set());
  const commit = (key: Measure) => {
    setTouched((s) => new Set(s).add(key));
    if (inRange(Number(typed[key]), key)) change({ [key]: Number(typed[key]) });
  };
  const measure = (key: Measure, label: string) => (
    <Field label={label} error={touched.has(key) ? errorOf(key) : undefined}>
      <Input
        inputMode="numeric"
        className="tabular-nums"
        value={typed[key]}
        onChange={(e) => setTyped((v) => ({ ...v, [key]: e.target.value.replace(/\D/g, '').slice(0, 3) }))}
        onBlur={() => commit(key)}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(key); }}
      />
    </Field>
  );

  const preset = LABEL_PRESETS.find(([w, h]) => w === settings.width && h === settings.height);
  const applyPreset = (value: string) => {
    const [width, height] = value.split('x').map(Number);
    if (!width || !height) return;
    setTyped((v) => ({ ...v, width: String(width), height: String(height) }));
    change({ width, height });
  };

  const shown = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    if (!term) return products ?? [];
    return (products ?? []).filter((p) => [p.name, p.sku, p.barcode].some((v) => v?.toLocaleLowerCase().includes(term)));
  }, [products, search]);

  const update = (mutate: (next: Map<string, string>) => void) =>
    setPicked((current) => {
      const next = new Map(current);
      mutate(next);
      return next;
    });
  const toggle = (id: string) => update((m) => { if (m.has(id)) m.delete(id); else m.set(id, String(settings.copies)); });
  const countOf = (value: string | undefined) => Math.min(LABEL_LIMITS.copies[1], Number(value) || 0);
  const total = [...picked.values()].reduce((sum, v) => sum + countOf(v), 0);

  // A scanned barcode adds one label and clears the box for the next scan
  const onScan = (box: HTMLInputElement) => {
    const code = search.trim();
    if (!code) return;
    const match = products?.find((p) => p.barcode === code) ?? (shown.length === 1 ? shown[0] : undefined);
    if (!match) {
      box.select(); // the next scan types over the failed one instead of after it
      if (shown.length === 0) toast.error(t('labels.unknownCode', { code }), { id: 'label-scan' });
      return;
    }
    update((m) => m.set(match.id, String(m.has(match.id) ? countOf(m.get(match.id)) + 1 : settings.copies)));
    setSearch('');
  };

  const matchStock = () => {
    const next = new Map<string, string>();
    for (const id of picked.keys()) {
      const stock = products?.find((p) => p.id === id)?.stock_quantity ?? 0;
      // Part of a unit (weighed goods) still gets one label
      if (stock > 0) next.set(id, String(Math.min(LABEL_LIMITS.copies[1], Math.max(1, Math.floor(stock)))));
    }
    setPicked(next);
    const skipped = picked.size - next.size;
    if (skipped > 0) toast.info(t('labels.noStockSkipped', { count: skipped }), { id: 'label-stock' });
  };

  const texts = { sku: t('labels.sku'), dualCurrency };
  const css = labelCss(settings);

  const print = async () => {
    if (!products) return;
    if (total > MAX_LABELS) {
      toast.error(t('labels.tooMany', { max: MAX_LABELS }));
      return;
    }
    const html = products.map((p) => renderLabel(p, settings, texts).repeat(countOf(picked.get(p.id)))).join('');
    setPrinting(true);
    const result = await printPage({
      title: t('labels.title'),
      html,
      css,
      paper: settings.paper === 'a4' ? 'A4' : { widthMm: settings.width, heightMm: settings.height },
    });
    setPrinting(false);
    if (result.ok) toast.success(t('labels.sent', { count: total }));
    else if (!result.cancelled) toast.error(result.message);
  };

  const sample = products?.find((p) => picked.has(p.id)) ?? shown[0] ?? products?.[0];

  // The first label that has to go without bars, among those about to print
  const barcodeProblem = useMemo(() => {
    const printing = products?.filter((p) => picked.has(p.id)) ?? [];
    for (const product of printing.length ? printing : sample ? [sample] : []) {
      const { problem } = fitLabel(product, settings, dualCurrency);
      if (problem) return { problem, name: product.name };
    }
    return undefined;
  }, [products, picked, sample, settings, dualCurrency]);

  // The panel is narrower on small screens, so the preview is scaled to its real box
  const previewBox = useRef<HTMLDivElement>(null);
  const [previewWidth, setPreviewWidth] = useState(200);
  useEffect(() => {
    const box = previewBox.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setPreviewWidth(entry.contentRect.width - 16));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const scale = Math.min(1.6, previewWidth / (settings.width * PX_PER_MM), PREVIEW_HEIGHT / (settings.height * PX_PER_MM));

  const columns: Column<Product>[] = [
    {
      key: 'select',
      header: '',
      className: 'w-10',
      cell: (p) => (
        <input type="checkbox" tabIndex={-1} aria-label={p.name} className="h-4 w-4 accent-accent" checked={picked.has(p.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(p.id)} />
      ),
    },
    {
      key: 'name',
      header: t('labels.product'),
      sortValue: (p) => p.name,
      cell: (p) => (
        <div className="min-w-0">
          <div className="font-medium">{p.name}</div>
          <div className="text-ink-faint">{p.barcode ? <span className="font-mono">{p.barcode}</span> : t('labels.noBarcode')}</div>
          <div className="tabular-nums text-ink-faint xl:hidden">{t('labels.stock')}: {formatNumber(p.stock_quantity ?? 0, 3)}</div>
        </div>
      ),
    },
    { key: 'price', header: t('labels.price'), align: 'right', sortValue: (p) => p.sale_price, cell: (p) => money(p.sale_price) },
    { key: 'stock', header: t('labels.stock'), align: 'right', className: 'hidden xl:table-cell', sortValue: (p) => p.stock_quantity, cell: (p) => formatNumber(p.stock_quantity ?? 0, 3) },
    {
      key: 'count',
      header: t('labels.labels'),
      align: 'right',
      className: 'w-28',
      cell: (p) => (
        <input
          inputMode="numeric"
          aria-label={t('labels.countFor', { name: p.name })}
          className="field-control !w-20 text-right tabular-nums"
          placeholder="0"
          value={picked.get(p.id) ?? ''}
          onClick={(e) => e.stopPropagation()}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const value = e.target.value.replace(/\D/g, '').slice(0, 3);
            // Kept while empty, so a new number can be typed over the old one
            update((m) => { if (value === '' && !m.has(p.id)) return; m.set(p.id, value); });
          }}
          onBlur={() => update((m) => { if (m.has(p.id) && countOf(m.get(p.id)) === 0) m.delete(p.id); })}
        />
      ),
    },
  ];

  return (
    <Page
      title={t('labels.title')}
      actions={
        <Button variant="primary" icon={Printer} loading={printing} disabled={total === 0} onClick={print}>
          {total > 0 ? t('labels.printCount', { count: total }) : t('labels.print')}
        </Button>
      }
      toolbar={
        <>
          <SearchInput className="w-72" value={search} onChange={setSearch} placeholder={t('labels.search')} autoFocus onKeyDown={(e) => { if (e.key === 'Enter') onScan(e.currentTarget); }} />
          <Button size="sm" disabled={shown.length === 0} onClick={() => update((m) => shown.forEach((p) => { if (!m.has(p.id)) m.set(p.id, String(settings.copies)); }))}>
            {t('labels.selectAll', { count: shown.length })}
          </Button>
          <Button size="sm" disabled={picked.size === 0} title={t('labels.useStockHint')} onClick={matchStock}>
            {t('labels.useStock')}
          </Button>
          <Button size="sm" variant="ghost" disabled={picked.size === 0} onClick={() => setPicked(new Map())}>{t('labels.clear')}</Button>
          {picked.size > 0 && <span className="text-sm text-ink-muted" role="status">{t('labels.selected', { count: picked.size })}</span>}
        </>
      }
    >
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1 overflow-hidden rounded-xl border border-line bg-surface">
          <DataTable
            caption={t('labels.title')}
            columns={columns}
            rows={shown}
            rowKey={(p) => p.id}
            loading={products === undefined}
            onRowClick={(p) => toggle(p.id)}
            empty={products?.length
              ? <EmptyState icon={Package} title={t('labels.noMatch')} action={<Button onClick={() => setSearch('')}>{t('labels.clearSearch')}</Button>} />
              : <EmptyState icon={Tags} title={t('labels.empty')} hint={t('labels.emptyHint')} action={onNavigate && <Button variant="primary" onClick={() => onNavigate('inventory', { new: '1' })}>{t('labels.addProduct')}</Button>} />}
          />
        </div>

        <div className="sticky top-0 max-h-[calc(100vh-11rem)] w-72 shrink-0 overflow-y-auto rounded-xl xl:w-80">
        <Panel title={t('labels.label')}>
          <div className="space-y-4">
            <div ref={previewBox} className="flex items-center justify-center overflow-hidden rounded-lg bg-surface-sunken" style={{ height: PREVIEW_HEIGHT + 16 }}>
              {sample && (
                <div style={{ width: settings.width * PX_PER_MM * scale, height: settings.height * PX_PER_MM * scale }}>
                  <HtmlPreview
                    label={t('labels.preview')}
                    html={renderLabel(sample, settings, texts)}
                    css={`${css}\n.label { margin: 0; border: 0; }`}
                    className="shadow-raised"
                    style={{ width: settings.width * PX_PER_MM, height: settings.height * PX_PER_MM, transform: `scale(${scale})`, transformOrigin: 'top left' }}
                  />
                </div>
              )}
            </div>

            <Field label={t('labels.size')}>
              <Select value={preset ? `${preset[0]}x${preset[1]}` : 'custom'} onChange={(e) => applyPreset(e.target.value)}>
                {LABEL_PRESETS.map(([w, h]) => <option key={`${w}x${h}`} value={`${w}x${h}`}>{t('labels.dimensions', { width: w, height: h })}</option>)}
                <option value="custom" disabled={Boolean(preset)}>{t('labels.custom')}</option>
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              {measure('width', t('labels.width'))}
              {measure('height', t('labels.height'))}
            </div>
            {barcodeProblem && (
              <p className="text-sm text-warn" role="status">{t(`labels.${barcodeProblem.problem}`, { name: barcodeProblem.name })}</p>
            )}

            <fieldset className="grid grid-cols-2 gap-x-3 gap-y-1">
              <legend className="mb-1.5 text-sm font-medium text-ink">{t('labels.show')}</legend>
              {(['showName', 'showPrice', 'showBarcode', 'showSku'] as const).map((key) => (
                <label key={key} className="flex min-h-8 items-center gap-2 text-sm text-ink">
                  <input type="checkbox" className="h-4 w-4 accent-accent" checked={settings[key]} onChange={(e) => change({ [key]: e.target.checked })} />
                  {t(`labels.${key}`)}
                </label>
              ))}
            </fieldset>

            <div>
              <p className="mb-1.5 text-sm font-medium text-ink">{t('labels.textSize')}</p>
              <Segmented
                className="flex"
                label={t('labels.textSize')}
                value={settings.fontSize}
                onChange={(fontSize) => change({ fontSize })}
                options={[{ value: 'small', label: t('labels.small') }, { value: 'medium', label: t('labels.medium') }, { value: 'large', label: t('labels.large') }]}
              />
            </div>

            <Field label={t('labels.printOn')} hint={settings.paper === 'a4' ? t('labels.sheetHint') : t('labels.rollHint')}>
              <Select value={settings.paper} onChange={(e) => change({ paper: e.target.value === 'a4' ? 'a4' : 'roll' })}>
                <option value="roll">{t('labels.roll')}</option>
                <option value="a4">{t('labels.sheet')}</option>
              </Select>
            </Field>

            {measure('copies', t('labels.copies'))}
          </div>
        </Panel>
        </div>
      </div>
    </Page>
  );
};

export default LabelPrintingScreen;
