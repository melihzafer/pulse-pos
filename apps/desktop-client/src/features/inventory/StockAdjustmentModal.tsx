import React, { useState } from 'react';
import { History } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  LocationService, StockAdjustmentReasonSchema, StockService, VariantService, db, logActivity, signedInPerson, useAuthStore, useSettingsStore,
} from '@pulse/core-logic';
import type { Product, StockAdjustmentReason, StockHistoryEntry } from '@pulse/core-logic';
import { Button, DataTable, EmptyState, Field, Input, Modal, Segmented, Select, Textarea, type Column } from '../../components/ui';
import { formatDate, formatTime } from '../../lib/format';
import { parseQuantity, quantityText } from './products/catalog';

interface StockAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  product?: Product;
  onAdjustmentComplete?: () => void;
}

type Mode = 'add' | 'remove' | 'set';
type Tab = 'adjust' | 'history';

export const StockAdjustmentModal: React.FC<StockAdjustmentModalProps> = ({ isOpen, product, ...rest }) =>
  isOpen && product ? <AdjustmentDialog key={product.id} product={product} {...rest} /> : null;

const AdjustmentDialog: React.FC<Omit<StockAdjustmentModalProps, 'isOpen' | 'product'> & { product: Product }> = ({
  product, onClose, onAdjustmentComplete,
}) => {
  const { t } = useTranslation('products');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canAdjust = useAuthStore((s) => s.hasPermission)('inventory.adjust');
  const [tab, setTab] = useState<Tab>(canAdjust ? 'adjust' : 'history');
  const [variantId, setVariantId] = useState('');
  const [mode, setMode] = useState<Mode>('add');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState<StockAdjustmentReason | ''>('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<{ variant?: string; amount?: string; reason?: string }>({});
  const [saving, setSaving] = useState(false);

  const variants = useLiveQuery(() => VariantService.getVariantsByProduct(product.id), [product.id]);
  const history = useLiveQuery(() => StockService.getHistory(product.id), [product.id]);
  const variant = variants?.find((v) => v.id === variantId);
  const needsVariant = Boolean(variants?.length);
  const allVariants = useLiveQuery(() => db.product_variants.where('product_id').equals(product.id).filter((v) => !v._deleted).toArray(), [product.id]);
  const unassigned = needsVariant && allVariants ? VariantService.unassignedStock(product, allVariants) : 0;
  const current = needsVariant ? variant?.stock_quantity : product.stock_quantity ?? 0;

  const quantity = parseQuantity(amount);
  const after = current === undefined || Number.isNaN(quantity)
    ? undefined
    : Math.round((mode === 'set' ? quantity : mode === 'add' ? current + quantity : current - quantity) * 1000) / 1000;
  const tooMuch = mode === 'remove' && current !== undefined && after !== undefined && after < 0;
  // A count that differs from the books is what "set to" is for, so that one reason is filled in
  const chosenReason = reason || (mode === 'set' ? 'counting_error' : '');
  const name = variant ? `${product.name} (${variant.name})` : product.name;

  const submit = async () => {
    // Until the variants are loaded it is not known whether one has to be picked
    if (saving || tab !== 'adjust' || !canAdjust || variants === undefined) return;
    const found: typeof errors = {};
    if (needsVariant && !variant) found.variant = t('stock.variantRequired');
    if (Number.isNaN(quantity) || (mode !== 'set' && quantity === 0)) found.amount = t('stock.quantityRequired');
    else if (tooMuch) found.amount = t('stock.tooMuch', { quantity: quantityText(current ?? 0) });
    else if (mode === 'set' && after === current) found.amount = t('stock.unchanged');
    if (!chosenReason) found.reason = t('stock.reasonRequired');
    setErrors(found);
    if (Object.keys(found).length > 0 || !chosenReason) return;

    setSaving(true);
    try {
      const tillLocation = useSettingsStore.getState().locationId || (await LocationService.getOrCreateDefaultLocation(workspaceId)).id;
      const change = mode === 'set' ? { setTo: quantity } : { quantityChange: mode === 'add' ? quantity : -quantity };
      const level = await StockService.adjustStock({
        ...change,
        productId: product.id,
        variantId: variant?.id,
        reason: chosenReason,
        notes: notes.trim() || undefined,
        userId: signedInPerson()?.id,
        locationId: tillLocation,
      });
      await logActivity('stock_adjust', 'product', t('log.adjusted', { name, from: quantityText(current ?? 0), to: quantityText(level), reason: t(`reason.${chosenReason}`) }), product.id);
      toast.success(t('stock.saved', { name, quantity: quantityText(level) }));
      onAdjustmentComplete?.();
      onClose();
    } catch (error) {
      console.error('Stock was not adjusted:', error);
      toast.error(t('stock.failed', { name }));
      setSaving(false);
    }
  };

  const why = (m: StockHistoryEntry) =>
    m.reason === 'correction' && m.adjustment_reason ? t(`reason.${m.adjustment_reason}`) : t(`movement.${m.reason}`);

  const columns: Column<StockHistoryEntry>[] = [
    {
      key: 'when',
      header: t('history.when'),
      className: 'whitespace-nowrap align-top',
      cell: (m) => (
        <>
          {formatDate(m.created_at)}
          <span className="block text-ink-faint">{formatTime(m.created_at)}</span>
        </>
      ),
    },
    {
      key: 'change',
      header: t('history.change'),
      align: 'right',
      className: 'align-top font-medium',
      cell: (m) => `${m.quantity_change > 0 ? '+' : '−'}${quantityText(Math.abs(m.quantity_change))}`,
    },
    {
      key: 'why',
      header: t('history.why'),
      className: 'align-top',
      cell: (m) => (
        <>
          {why(m)}
          {m.variantName && <span className="block text-ink-muted">{m.variantName}</span>}
          {m.adjustment_notes && <span className="block break-words text-ink-faint">{m.adjustment_notes}</span>}
        </>
      ),
    },
    { key: 'who', header: t('history.who'), className: 'align-top', cell: (m) => m.by ?? <span className="text-ink-faint">–</span> },
  ];

  const action = Number.isNaN(quantity) ? t('stock.save') : t(`stock.confirm.${mode}`, { quantity: quantityText(quantity) });

  return (
    <Modal
      open
      size="md"
      title={t(canAdjust ? 'stock.title' : 'history.title')}
      description={product.name}
      onClose={onClose}
      onSubmit={() => void submit()}
      dismissible={!saving}
      flush
      footer={
        tab === 'adjust' ? (
          <>
            <Button onClick={onClose} disabled={saving}>{t('form.cancel')}</Button>
            <Button type="submit" variant="primary" loading={saving}>{action}</Button>
          </>
        ) : (
          <Button onClick={onClose}>{t('history.close')}</Button>
        )
      }
    >
      {canAdjust && (
        <div className="px-5 pt-4">
          <Segmented<Tab>
            label={t('stock.title')}
            value={tab}
            onChange={setTab}
            options={[{ value: 'adjust', label: t('stock.tab') }, { value: 'history', label: t('history.tab') }]}
          />
        </div>
      )}

      {tab === 'history' ? (
        <div className="pt-2">
          <DataTable
            caption={t('history.tab')}
            columns={columns}
            rows={history ?? []}
            rowKey={(m) => m.id}
            loading={!history}
            pageSize={30}
            empty={<EmptyState icon={History} title={t('history.emptyTitle')} hint={t('history.emptyHint')} />}
          />
        </div>
      ) : (
        <div className="space-y-4 p-5 pt-4">
          {unassigned > 0 && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">{t('stock.unassigned', { quantity: quantityText(unassigned) })}</p>}
          {needsVariant && (
            <Field label={t('stock.variant')} error={errors.variant} required>
              <Select value={variantId} onChange={(e) => { setVariantId(e.target.value); setErrors({}); }}>
                <option value="">{t('stock.chooseVariant')}</option>
                {variants?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select>
            </Field>
          )}
          <Segmented<Mode>
            label={t('stock.mode')}
            value={mode}
            onChange={(next) => { setMode(next); setErrors({}); }}
            size="lg"
            className="flex w-full"
            options={[
              { value: 'add', label: t('stock.add') },
              { value: 'remove', label: t('stock.remove') },
              { value: 'set', label: t('stock.set') },
            ]}
          />
          <div className="grid grid-cols-2 items-start gap-4">
            <Field label={mode === 'set' ? t('stock.newLevel') : t('stock.quantity')} error={errors.amount} required>
              <Input
                data-autofocus
                value={amount}
                onChange={(e) => { setAmount(e.target.value); setErrors({}); }}
                inputMode="decimal"
                autoComplete="off"
                className="!h-12 text-right !text-xl font-semibold"
              />
            </Field>
            <dl className="grid grid-cols-2 gap-4" aria-live="polite">
              <div>
                <dt className="mb-1.5 text-sm font-medium text-ink-muted">{t('stock.now')}</dt>
                <dd className="flex h-12 items-center text-xl font-semibold tabular-nums">{current === undefined ? '–' : quantityText(current)}</dd>
              </div>
              <div>
                <dt className="mb-1.5 text-sm font-medium text-ink-muted">{t('stock.after')}</dt>
                <dd className={`flex h-12 items-center text-xl font-semibold tabular-nums ${tooMuch ? 'text-bad' : ''}`}>{after === undefined ? '–' : quantityText(after)}</dd>
              </div>
            </dl>
          </div>
          <Field label={t('stock.reason')} error={errors.reason} required>
            <Select value={chosenReason} onChange={(e) => { setReason(e.target.value as StockAdjustmentReason | ''); setErrors({}); }}>
              <option value="">{t('stock.chooseReason')}</option>
              {StockAdjustmentReasonSchema.options.map((value) => <option key={value} value={value}>{t(`reason.${value}`)}</option>)}
            </Select>
          </Field>
          <Field label={t('stock.note')}>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </Field>
        </div>
      )}
    </Modal>
  );
};
