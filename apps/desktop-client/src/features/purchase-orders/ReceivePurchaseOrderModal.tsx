import { Fragment, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  PurchaseOrderService, db, logActivity, signedInPerson, usePerson, type LocalProduct, type LocalPurchaseOrder,
  type LocalPurchaseOrderItem, type ProductVariant,
} from '@pulse/core-logic';
import { Button, confirm, Input, Modal, SkeletonRows, Textarea } from '../../components/ui';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { usePermission } from '../../hooks/usePermission';
import { formatDate, formatNumber, toDateInput } from '../../lib/format';
import { parseQuantity } from './catalog';

interface ReceivePurchaseOrderModalProps {
  purchaseOrder: LocalPurchaseOrder;
  onClose: () => void;
  onSuccess: () => void;
}

interface Entry {
  quantity?: string;
  batch?: string;
  expiry?: string;
}

/** One quantity field: an order line, or one variant of it */
interface Row {
  item: LocalPurchaseOrderItem;
  product: LocalProduct | undefined;
  open: number;
  key: string;
  variant: ProductVariant | undefined;
  prefill: number;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export function ReceivePurchaseOrderModal({ purchaseOrder, onClose, onSuccess }: ReceivePurchaseOrderModalProps) {
  const { t } = useTranslation('purchasing');
  const person = usePerson();
  const canOrder = usePermission('suppliers.orders');
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  /** The first scan turns the prefilled amounts into a count from zero */
  const [counting, setCounting] = useState(false);
  const [updateCost, setUpdateCost] = useState(true);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const data = useLiveQuery(async () => {
    const rows = await PurchaseOrderService.getPOItemsWithProducts(purchaseOrder.id);
    const barcodes = await db.product_barcodes.filter((b) => !b._deleted).toArray();
    const variants = await db.product_variants.where('product_id').anyOf(rows.map((r) => r.item.product_id))
      .filter((v) => !v._deleted && v.is_active).sortBy('name');
    const links = await db.product_suppliers.where('supplier_id').equals(purchaseOrder.supplier_id).filter((l) => !l._deleted).toArray();
    return { rows, barcodes, variants, links };
  }, [purchaseOrder.id]);

  const open = (data?.rows ?? [])
    .map(({ item, product }) => ({ item, product, open: round(item.quantity_ordered - item.quantity_received) }))
    .filter((row) => row.open > 0);
  const complete = (data?.rows.length ?? 0) - open.length;

  // A product with variants gets one field per variant, because that is the stock the till sells from
  const rows = open.flatMap((row): Row[] => {
    const own = (data?.variants ?? []).filter((v) => v.product_id === row.item.product_id);
    if (own.length === 0) return [{ ...row, key: row.item.id, variant: undefined, prefill: row.open }];
    // How a delivery splits over several variants cannot be guessed
    return own.map((variant) => ({ ...row, key: `${row.item.id}:${variant.id}`, variant, prefill: own.length === 1 ? row.open : 0 }));
  });
  const parsed = rows.map((row) => {
    const text = entries[row.key]?.quantity ?? (counting ? '0' : String(row.prefill));
    const quantity = text.trim() === '' ? 0 : parseQuantity(text);
    return { ...row, text, quantity, entry: entries[row.key] ?? {} };
  });
  const totalOf = (itemId: string) => round(parsed.reduce((sum, l) => sum + (l.item.id === itemId && l.quantity >= 0 ? l.quantity : 0), 0));
  const lines = parsed.map((line) => {
    const tooMany = totalOf(line.item.id) > line.open ? t('receive.tooMany', { count: line.open }) : undefined;
    const bad = line.quantity >= 0 ? undefined : t('receive.badNumber');
    return { ...line, error: bad ?? tooMany };
  });
  const units = round(lines.reduce((sum, l) => sum + (l.error ? 0 : l.quantity), 0));
  const invalid = lines.some((l) => l.error);
  const dirty = Object.keys(entries).length > 0 || note.trim() !== '' || counting;

  const edit = (id: string, patch: Entry) => setEntries((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  const fill = (value: (prefill: number) => number) => {
    setCounting(false);
    setEntries((all) => Object.fromEntries(rows.map((row) => [row.key, { ...all[row.key], quantity: String(value(row.prefill)) }])));
  };

  useBarcodeScanner({
    onScan: (code) => {
      // The same codes, ignoring case, that add a product to an order (findByCode in catalog.ts)
      const wanted = code.trim().toLowerCase();
      const is = (value: string | undefined) => value?.toLowerCase() === wanted;
      const ofVariant = (v: ProductVariant) => is(v.barcode) || is(v.sku);
      const supplierCode = (productId: string) => data?.links.some((l) => l.product_id === productId && is(l.supplier_sku));
      const direct = lines.find((l) => l.variant && ofVariant(l.variant))
        ?? lines.find((l) => is(l.product?.barcode) || is(l.product?.sku) || supplierCode(l.item.product_id));
      const extra = direct ? undefined : data?.barcodes.find((b) => b.barcode === code.trim());
      const line = direct ?? lines.find((l) => l.item.product_id === extra?.product_id);
      if (!line) { toast.error(t('receive.notOnOrder', { code })); return; }
      if (line.variant && !ofVariant(line.variant)) {
        toast.error(t('receive.scanVariant', { name: line.item.product_name }));
        return;
      }
      const before = counting ? parseQuantity(line.text) || 0 : 0;
      const next = round(before + (extra?.multiplier ?? 1));
      if (round((counting ? totalOf(line.item.id) : 0) + (extra?.multiplier ?? 1)) > line.open) { toast.error(t('receive.scanTooMany', { name: line.item.product_name, count: line.open })); return; }
      if (!counting) {
        setCounting(true);
        setEntries((all) => Object.fromEntries(Object.entries(all).map(([id, e]) => [id, { batch: e.batch, expiry: e.expiry }])));
        toast.info(t('receive.countingStarted'));
      }
      edit(line.key, { quantity: String(next) });
    },
  });

  const close = async () => {
    if (dirty && !(await confirm({ title: t('receive.discardTitle'), message: t('receive.discardMessage'), confirmLabel: t('form.discard'), danger: true }))) return;
    onClose();
  };

  /** A second click in the same tick still sees the old state */
  const busy = useRef(false);

  const receive = async () => {
    if (busy.current || !canOrder || invalid || units <= 0) return;
    busy.current = true;
    setSaving(true);
    const stamped = note.trim() && `${formatDate(new Date())}${person ? `, ${person.name}` : ''}: ${note.trim()}`;
    try {
      await PurchaseOrderService.receiveItems(
        purchaseOrder.id,
        lines.filter((l) => l.quantity > 0).map((l) => ({
          itemId: l.item.id,
          variantId: l.variant?.id,
          quantityReceived: l.quantity,
          batchNumber: l.entry.batch,
          expiryDate: l.entry.expiry ? new Date(`${l.entry.expiry}T12:00:00`).toISOString() : undefined,
        })),
        { note: stamped || undefined, updateCost, userId: signedInPerson()?.id }
      );
      const message = t('toast.received', { count: units, number: purchaseOrder.po_number });
      void logActivity('stock_adjust', 'purchase_order', message, purchaseOrder.id);
      toast.success(message);
      onSuccess();
    } catch (error) {
      console.error('Receiving failed:', error);
      toast.error(t('toast.receiveFailed'));
      busy.current = false;
      setSaving(false);
    }
  };

  const noEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault(); };

  return (
    <Modal
      open
      size="xl"
      title={t('receive.title', { number: purchaseOrder.po_number })}
      description={t('receive.hint')}
      onClose={() => void close()}
      onSubmit={() => void receive()}
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" onClick={() => void close()} disabled={saving}>{t('form.cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={invalid || units <= 0 || !canOrder}>{t('receive.submit', { count: units, amount: formatNumber(units, 3) })}</Button>
        </>
      }
    >
      {!data ? <SkeletonRows rows={3} /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-muted">
              {counting ? t('receive.counting') : rows.every((row) => row.prefill === row.open) && t('receive.prefilled')}
              {complete > 0 && ` ${t('receive.complete', { count: complete })}`}
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => fill((remaining) => remaining)}>{t('receive.all')}</Button>
              <Button size="sm" onClick={() => fill(() => 0)}>{t('receive.none')}</Button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-ink-muted">
                  <th scope="col" className="h-10 px-3 text-left font-medium">{t('columns.product')}</th>
                  <th scope="col" className="w-20 px-3 text-right font-medium">{t('columns.open')}</th>
                  <th scope="col" className="w-28 px-3 text-right font-medium">{t('columns.receiveNow')}</th>
                  <th scope="col" className="w-28 px-3 text-right font-medium">{t('columns.stockAfter')}</th>
                  <th scope="col" className="w-40 px-3 text-left font-medium">{t('columns.batch')}</th>
                  <th scope="col" className="w-44 px-3 text-left font-medium">{t('columns.expiry')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {lines.map((line, i) => {
                  const name = line.variant ? `${line.item.product_name}, ${line.variant.name}` : line.item.product_name;
                  const stock = line.variant ?? line.product;
                  const first = lines[i - 1]?.item.id !== line.item.id;
                  return (
                    <Fragment key={line.key}>
                      {line.variant && first && (
                        <tr className="align-top">
                          <td className="px-3 py-2">
                            <p className="flex min-h-10 items-center text-ink">{line.item.product_name}</p>
                            {totalOf(line.item.id) > line.open && <p role="alert" className="text-bad">{t('receive.tooMany', { count: line.open })}</p>}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums leading-10">{formatNumber(line.open, 3)}</td>
                          <td colSpan={4} className="px-3 py-2 leading-10 text-ink-muted">{t('receive.variantHint')}</td>
                        </tr>
                      )}
                      <tr className="align-top">
                        <td className={line.variant ? 'py-2 pl-8 pr-3' : 'px-3 py-2'}>
                          <p className="flex min-h-10 items-center text-ink">{line.variant?.name ?? line.item.product_name}</p>
                          {line.error && !(line.variant && line.quantity >= 0) && <p role="alert" className="text-bad">{line.error}</p>}
                          {line.entry.expiry && line.entry.expiry < toDateInput() && <p className="text-warn">{t('receive.expired')}</p>}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums leading-10">{line.variant ? '' : formatNumber(line.open, 3)}</td>
                        <td className="px-3 py-2">
                          <Input
                            inputMode="decimal"
                            className="text-right"
                            aria-label={t('receive.quantityOf', { name })}
                            aria-invalid={line.error ? true : undefined}
                            value={line.text}
                            onChange={(e) => edit(line.key, { quantity: e.target.value })}
                            onFocus={(e) => e.target.select()}
                            onKeyDown={noEnter}
                          />
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums leading-10">
                          {stock ? formatNumber(stock.stock_quantity + (line.error ? 0 : line.quantity), 3) : t('receive.productGone')}
                        </td>
                        <td className="px-3 py-2">
                          {!line.variant && <Input aria-label={t('receive.batchOf', { name })} value={line.entry.batch ?? ''} onChange={(e) => edit(line.key, { batch: e.target.value })} onKeyDown={noEnter} />}
                        </td>
                        <td className="px-3 py-2">
                          {!line.variant && <Input type="date" aria-label={t('receive.expiryOf', { name })} value={line.entry.expiry ?? ''} onChange={(e) => edit(line.key, { expiry: e.target.value })} onKeyDown={noEnter} />}
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.some((row) => !row.variant) && <p className="text-sm text-ink-faint">{t('receive.batchHint')}</p>}

          <label className="flex min-h-10 items-center gap-3 text-sm text-ink">
            <input type="checkbox" className="h-4 w-4 accent-accent" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} />
            {t('receive.updateCost')}
          </label>

          <div>
            <label htmlFor="receive-note" className="mb-1.5 block text-sm font-medium text-ink">{t('receive.note')}</label>
            <Textarea id="receive-note" rows={2} placeholder={t('receive.notePlaceholder')} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
      )}
    </Modal>
  );
}
