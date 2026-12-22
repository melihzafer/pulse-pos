import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  BatchService, daysToExpiry, db, logActivity, roundMoney,
  type BatchHistoryEntry, type Product, type ProductBatch, type StockAdjustmentReason,
} from '@pulse/core-logic';
import { Button, DataTable, EmptyState, Field, Input, Modal, Segmented, Select, confirm, type Column } from '../../../components/ui';
import { formatDate, formatDateTime, money, parseAmount, toDateInput } from '../../../lib/format';
import { amountText, parseQuantity, quantityText } from '../products/catalog';
import { signed, useStaffNames } from './shared';

export interface Scan {
  code: string;
  /** Lets the same code be scanned twice */
  at: number;
}

/** A product with the codes it can be found by. Products with variants cannot have batches. */
interface Choice {
  product: Product;
  codes: string[];
  /** Units in stock that no batch accounts for */
  free: number;
}

const useChoices = (workspaceId: string) =>
  useLiveQuery(async (): Promise<Choice[]> => {
    const [products, variants, barcodes, batches] = await Promise.all([
      db.products.where('workspace_id').equals(workspaceId).filter((p) => !p._deleted).toArray(),
      db.product_variants.filter((v) => !v._deleted && v.is_active).toArray(),
      db.product_barcodes.filter((b) => !b._deleted).toArray(),
      db.product_batches.filter((b) => !b._deleted).toArray(),
    ]);
    const withVariants = new Set(variants.map((v) => v.product_id));
    return products
      .filter((p) => !withVariants.has(p.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((product) => ({
        product,
        codes: [product.barcode, product.sku, ...barcodes.filter((b) => b.product_id === product.id).map((b) => b.barcode)]
          .filter((c): c is string => Boolean(c)),
        free: Math.max(0, Math.round((product.stock_quantity - batches.filter((b) => b.product_id === product.id).reduce((s, b) => s + b.quantity, 0)) * 1000) / 1000),
      }));
  }, [workspaceId]);

interface PickerProps {
  choices: Choice[];
  onPick: (choice: Choice) => void;
  id?: string;
  autoFocus?: boolean;
}

/** Type part of a name or a code, then pick with the arrow keys and Enter. */
const ProductPicker: React.FC<PickerProps> = ({ choices, onPick, ...field }) => {
  const { t } = useTranslation('stock');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const needle = query.trim().toLowerCase();
  const matches = choices
    .filter((c) => !needle || c.product.name.toLowerCase().includes(needle) || c.codes.some((code) => code.toLowerCase().includes(needle)))
    .slice(0, 5);

  return (
    <div>
      <Input
        {...field}
        data-autofocus
        autoComplete="off"
        role="combobox"
        aria-expanded
        aria-controls="batch-products"
        aria-activedescendant={matches[active] ? `batch-product-${matches[active].product.id}` : undefined}
        placeholder={t('receive.searchProduct')}
        value={query}
        onChange={(e) => { setQuery(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.min(matches.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1))));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (matches[active]) onPick(matches[active]);
          }
        }}
      />
      <ul id="batch-products" role="listbox" className="mt-1 h-[12.5rem] overflow-y-auto rounded-lg border border-line">
        {matches.map((c, i) => (
          <li
            key={c.product.id}
            id={`batch-product-${c.product.id}`}
            role="option"
            aria-selected={i === active}
            onClick={() => onPick(c)}
            onMouseEnter={() => setActive(i)}
            className={clsx('flex h-10 cursor-pointer items-center justify-between gap-3 px-3 text-sm', i === active && 'bg-accent-soft text-accent-ink')}
          >
            <span className="truncate">{c.product.name}</span>
            <span className="shrink-0 tabular-nums text-ink-muted">{t('receive.inStock', { value: quantityText(c.product.stock_quantity) })}</span>
          </li>
        ))}
        {matches.length === 0 && <li className="px-3 py-3 text-sm text-ink-muted">{t('receive.noProduct')}</li>}
      </ul>
    </div>
  );
};

interface ReceiveProps {
  workspaceId: string;
  locationId?: string;
  userId?: string;
  scan?: Scan;
  onClose: () => void;
}

export const ReceiveBatchDialog: React.FC<ReceiveProps> = ({ workspaceId, locationId, userId, scan, onClose }) => {
  const { t } = useTranslation('stock');
  const choices = useChoices(workspaceId);
  const suppliers = useLiveQuery(() => db.suppliers.filter((s) => !s._deleted && s.is_active !== false && s.workspace_id === workspaceId).sortBy('name'), [workspaceId]);
  const [productId, setProductId] = useState<string>();
  const [batchNumber, setBatchNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [quantity, setQuantity] = useState('');
  const [cost, setCost] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [mode, setMode] = useState<'add' | 'label'>('add');
  const [errors, setErrors] = useState<{ product?: string; quantity?: string; cost?: string }>({});
  const [saving, setSaving] = useState(false);
  const chosen = choices?.find((c) => c.product.id === productId);
  const batchInput = useRef<HTMLInputElement>(null);
  // The picker takes focus by itself only when it comes back; on opening the dialog does that
  const changing = useRef(false);

  // The focused picker disappears once a product is chosen
  useEffect(() => {
    if (productId) batchInput.current?.focus();
  }, [productId]);

  const pick = (choice: Choice) => {
    setProductId(choice.product.id);
    setCost(amountText(choice.product.cost_price));
    setErrors({});
  };

  // A scan while the dialog is open chooses the product
  useEffect(() => {
    if (!scan || saving) return;
    const match = choices?.find((c) => c.codes.some((code) => code.toLowerCase() === scan.code.toLowerCase()));
    if (match) pick(match);
    else toast.error(t('receive.unknownCode', { code: scan.code }));
    // Only a new scan should change the choice, not a change of the product list
  }, [scan?.at]);

  const submit = async () => {
    if (saving) return;
    const units = parseQuantity(quantity);
    const price = cost.trim() ? parseAmount(cost) : chosen?.product.cost_price ?? 0;
    const problems = {
      product: chosen ? undefined : t('receive.needProduct'),
      quantity: !(units > 0)
        ? t('receive.needQuantity')
        : chosen && mode === 'label' && units > chosen.free
          ? t('receive.tooMany', { value: quantityText(chosen.free) })
          : undefined,
      cost: price >= 0 ? undefined : t('receive.badCost'),
    };
    setErrors(problems);
    if (!chosen || problems.quantity || problems.cost) return;

    // A mistyped year would book expired goods into stock, which only a write-off undoes
    if (expiry && daysToExpiry(expiry) < 0) {
      const ok = await confirm({
        title: t('receive.expiredTitle'),
        message: t('receive.expiredMessage', { date: formatDate(`${expiry}T00:00`) }),
        confirmLabel: t('receive.expiredAction'),
        danger: true,
      });
      if (!ok) return;
    }

    setSaving(true);
    try {
      const batch = await BatchService.receive({
        workspaceId,
        locationId,
        userId,
        productId: chosen.product.id,
        batchNumber: batchNumber.trim() || undefined,
        expiryDate: expiry || undefined,
        quantity: units,
        cost: roundMoney(price),
        supplierId: supplierId || undefined,
        addToStock: mode === 'add',
      });
      const details = { name: chosen.product.name, quantity: quantityText(units) };
      await logActivity('stock_adjust', 'batch', t(mode === 'add' ? 'log.received' : 'log.labelled', details), batch.id);
      toast.success(t(mode === 'add' ? 'receive.done' : 'receive.labelled', details));
      onClose();
    } catch (error) {
      console.error('Batch was not saved:', error);
      toast.error(t('receive.failed'));
      setSaving(false);
    }
  };

  const units = parseQuantity(quantity);

  return (
    <Modal
      open
      title={t('receive.title')}
      onClose={onClose}
      onSubmit={submit}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('common.cancel', { ns: 'translation' })}</Button>
          <Button type="submit" variant="primary" loading={saving}>{t('receive.action')}</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        {chosen ? (
          <div className="col-span-2 flex items-center justify-between gap-3 rounded-lg bg-surface-sunken px-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-ink">{chosen.product.name}</p>
              <p className="text-sm tabular-nums text-ink-muted">
                {t('receive.stockNow', { value: quantityText(chosen.product.stock_quantity), free: quantityText(chosen.free) })}
              </p>
            </div>
            <Button size="sm" onClick={() => { changing.current = true; setProductId(undefined); }}>{t('receive.change')}</Button>
          </div>
        ) : (
          <Field label={t('col.product')} required error={errors.product} className="col-span-2">
            <ProductPicker choices={choices ?? []} onPick={pick} autoFocus={changing.current} />
          </Field>
        )}
        <Field label={t('col.batch')} hint={t('receive.batchHint')}>
          <Input ref={batchInput} value={batchNumber} maxLength={40} onChange={(e) => setBatchNumber(e.target.value)} />
        </Field>
        <Field label={t('receive.expiry')} hint={t('receive.expiryHint')}>
          <Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
        </Field>
        <Field label={t('col.quantity')} required error={errors.quantity}>
          <Input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </Field>
        <Field label={t('receive.cost')} error={errors.cost}>
          <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
        </Field>
        <Field label={t('col.supplier')} className="col-span-2">
          <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">{t('receive.noSupplier')}</option>
            {suppliers?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <div className="col-span-2">
          <p className="mb-1.5 text-sm font-medium text-ink">{t('receive.stockQuestion')}</p>
          <Segmented
            label={t('receive.stockQuestion')}
            value={mode}
            onChange={setMode}
            className="w-full"
            options={[{ value: 'add', label: t('receive.add') }, { value: 'label', label: t('receive.label') }]}
          />
          <p className="mt-1.5 text-sm text-ink-faint">
            {mode === 'label'
              ? t('receive.labelHint')
              : chosen && units > 0
                ? t('receive.after', { value: quantityText(Math.round((chosen.product.stock_quantity + units) * 1000) / 1000) })
                : t('receive.addHint')}
          </p>
        </div>
      </div>
    </Modal>
  );
};

export interface BatchRow {
  batch: ProductBatch;
  product: Product;
  supplier?: string;
  days?: number;
}

const REASONS: StockAdjustmentReason[] = ['expired', 'damaged', 'theft', 'sample', 'other'];

export const WriteOffDialog: React.FC<{ row: BatchRow; userId?: string; onClose: () => void }> = ({ row, userId, onClose }) => {
  const { t } = useTranslation('stock');
  const { batch, product } = row;
  const [quantity, setQuantity] = useState(quantityText(batch.quantity));
  const [reason, setReason] = useState<StockAdjustmentReason>(row.days !== undefined && row.days < 0 ? 'expired' : 'damaged');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const units = parseQuantity(quantity);

  const submit = async () => {
    if (saving) return;
    if (!(units > 0) || units > batch.quantity) {
      setError(t('writeOff.badQuantity', { max: quantityText(batch.quantity) }));
      return;
    }
    setError(undefined);
    const details = { name: product.name, quantity: quantityText(units) };
    const ok = await confirm({
      title: t('writeOff.confirmTitle', details),
      message: [
        t('writeOff.confirmMessage', { value: money(roundMoney(units * batch.cost)) }),
        units > product.stock_quantity ? t('writeOff.stockShort', { value: quantityText(Math.max(product.stock_quantity, 0)) }) : '',
      ].filter(Boolean).join(' '),
      confirmLabel: t('writeOff.action'),
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      await BatchService.writeOff({ batchId: batch.id, quantity: units, reason, notes: note.trim() || undefined, userId });
      await logActivity('stock_adjust', 'batch', t('log.writtenOff', { ...details, reason: t(`reason.${reason}`) }), batch.id);
      toast.success(t('writeOff.done', details));
      onClose();
    } catch (failure) {
      console.error('Batch was not written off:', failure);
      toast.error(t('writeOff.failed'));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={t('writeOff.title', { name: product.name })}
      description={t('writeOff.description')}
      onClose={onClose}
      onSubmit={submit}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('common.cancel', { ns: 'translation' })}</Button>
          <Button type="submit" variant="danger" loading={saving}>{t('writeOff.action')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('col.quantity')} required error={error} hint={t('writeOff.inBatch', { value: quantityText(batch.quantity) })}>
          <Input data-autofocus inputMode="decimal" value={quantity} onFocus={(e) => e.target.select()} onChange={(e) => setQuantity(e.target.value)} />
        </Field>
        <Field label={t('writeOff.reason')}>
          <Select value={reason} onChange={(e) => setReason(e.target.value as StockAdjustmentReason)}>
            {REASONS.map((r) => <option key={r} value={r}>{t(`reason.${r}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('writeOff.note')}>
          <Input value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
};

export const BatchHistoryDialog: React.FC<{ row: BatchRow; onClose: () => void }> = ({ row, onClose }) => {
  const { t } = useTranslation('stock');
  const names = useStaffNames();
  const entries = useLiveQuery(() => BatchService.getHistory(row.batch.id), [row.batch.id]);
  const columns: Column<BatchHistoryEntry>[] = [
    { key: 'date', header: t('col.date'), cell: (e) => <span className="whitespace-nowrap">{formatDateTime(e.created_at)}</span> },
    {
      key: 'what',
      header: t('col.what'),
      cell: (e) => (
        <div>
          <span className="block">{t(`movement.${e.type}`)}</span>
          {(e.reason || e.notes) && <span className="block text-ink-faint">{[e.reason && t(`reason.${e.reason}`), e.notes].filter(Boolean).join(', ')}</span>}
        </div>
      ),
    },
    { key: 'person', header: t('col.person'), cell: (e) => (e.user_id && names.get(e.user_id)) || '–' },
    { key: 'change', header: t('col.change'), align: 'right', cell: (e) => signed(e.quantity) },
    { key: 'left', header: t('col.left'), align: 'right', cell: (e) => quantityText(e.balance_after) },
  ];
  const facts = [
    row.batch.batch_number && t('history.batch', { number: row.batch.batch_number }),
    t('history.received', { date: formatDateTime(row.batch.received_at ?? toDateInput()) }),
    row.supplier,
  ].filter(Boolean).join(', ');
  return (
    <Modal open size="lg" flush title={row.product.name} description={facts} onClose={onClose} footer={<Button onClick={onClose}>{t('common.close', { ns: 'translation' })}</Button>}>
      <DataTable columns={columns} rows={entries ?? []} loading={!entries} rowKey={(e) => e.id} empty={<EmptyState title={t('history.noEntries')} />} />
    </Modal>
  );
};
