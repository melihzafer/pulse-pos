import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  PurchaseOrderService, SupplierService, lineTotal, logActivity, orderTotals, roundMoney, signedInPerson,
  splitOrderNotes, useSettingsStore, type LocalPurchaseOrder, type LocalPurchaseOrderItem,
} from '@pulse/core-logic';
import { Button, confirm, Field, IconButton, Input, Modal, Select, Textarea } from '../../components/ui';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { useBusiness } from '../../hooks/useBusiness';
import { usePermission } from '../../hooks/usePermission';
import { formatNumber, money, parseAmount, toDateInput } from '../../lib/format';
import { costText, findByCode, parseCost, parseQuantity, useCatalog, type CatalogProduct } from './catalog';
import { ProductPicker } from './ProductPicker';

interface Line {
  productId: string;
  name: string;
  quantity: string;
  cost: string;
}

interface CreatePurchaseOrderModalProps {
  onClose: () => void;
  onSuccess: (orderId: string) => void;
  /** Opens a draft for editing */
  draft?: { po: LocalPurchaseOrder; items: LocalPurchaseOrderItem[] };
  supplierId?: string;
}

const amountOf = (text: string) => (text.trim() === '' ? 0 : parseAmount(text));
const dateInDays = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toDateInput(date);
};

export function CreatePurchaseOrderModal({ onClose, onSuccess, draft, supplierId: presetSupplier }: CreatePurchaseOrderModalProps) {
  const { t } = useTranslation('purchasing');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const taxRate = useBusiness().default_tax_rate ?? 20;
  const canOrder = usePermission('suppliers.orders');

  const [supplierId, setSupplierId] = useState(draft?.po.supplier_id ?? presetSupplier ?? '');
  const [expected, setExpected] = useState(draft?.po.expected_delivery_date ? toDateInput(new Date(draft.po.expected_delivery_date)) : '');
  const [dateTyped, setDateTyped] = useState(Boolean(draft));
  const [lines, setLines] = useState<Line[]>(() =>
    draft?.items.map((i) => ({ productId: i.product_id, name: i.product_name, quantity: String(i.quantity_ordered), cost: costText(i.unit_cost) })) ?? []);
  const [tax, setTax] = useState(draft?.po.tax ? String(draft.po.tax) : '');
  const [shipping, setShipping] = useState(draft?.po.shipping ? String(draft.po.shipping) : '');
  const [note, setNote] = useState(splitOrderNotes(draft?.po.notes).order);
  const [dirty, setDirty] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState<'draft' | 'sent' | null>(null);

  const suppliers = useLiveQuery(async () => (await SupplierService.getSuppliers(workspaceId)).sort((a, b) => a.name.localeCompare(b.name)), [workspaceId]);
  const catalog = useCatalog(workspaceId, supplierId || undefined);
  const lowStock = useLiveQuery(
    () => (supplierId ? PurchaseOrderService.getLowStockProducts(workspaceId, supplierId) : Promise.resolve([])),
    [workspaceId, supplierId]
  );

  const supplier = suppliers?.find((s) => s.id === supplierId);
  const choices = suppliers?.filter((s) => s.is_active || s.id === draft?.po.supplier_id) ?? [];

  // The lead time gives the expected date until someone types their own
  const leadTime = supplier?.lead_time_days;
  useEffect(() => {
    if (!dateTyped) setExpected(leadTime === undefined ? '' : dateInDays(leadTime));
  }, [leadTime, supplierId, dateTyped]);

  const onList = new Set(lines.map((l) => l.productId));
  const suggestions = (lowStock ?? []).filter((s) => s.suggestedQuantity > 0 && !onList.has(s.product.id));

  const parsed = lines.map((l) => ({ quantity: parseQuantity(l.quantity), cost: l.cost.trim() === '' ? 0 : parseCost(l.cost) }));
  const taxAmount = amountOf(tax);
  const shippingAmount = amountOf(shipping);
  const totals = orderTotals(
    parsed.map((p) => ({ quantityOrdered: p.quantity || 0, unitCost: p.cost || 0 })),
    taxAmount || 0, shippingAmount || 0
  );
  const vatSuggestion = roundMoney((totals.subtotal * taxRate) / 100);

  const change = (apply: () => void) => { apply(); setDirty(true); };
  const update = (productId: string, field: 'quantity' | 'cost', value: string) =>
    change(() => setLines((list) => list.map((l) => (l.productId === productId ? { ...l, [field]: value } : l))));

  const costFor = (productId: string, fallback = 0) => catalog?.products.find((p) => p.id === productId)?.cost ?? fallback;

  /** Picking or scanning a product that is already listed adds to its quantity */
  const add = (product: CatalogProduct, multiplier: number) => change(() =>
    setLines((list) =>
      list.some((l) => l.productId === product.id)
        ? list.map((l) => (l.productId === product.id ? { ...l, quantity: String(Math.round(((parseQuantity(l.quantity) || 0) + multiplier) * 1000) / 1000) } : l))
        : [...list, { productId: product.id, name: product.name, quantity: String(multiplier), cost: costText(product.cost) }]
    ));

  const addSuggested = () => change(() =>
    setLines((list) => [
      ...list,
      ...suggestions.map((s) => ({
        productId: s.product.id,
        name: s.product.name,
        quantity: String(s.suggestedQuantity),
        cost: costText(costFor(s.product.id, s.product.cost_price)),
      })),
    ]));

  useBarcodeScanner({
    onScan: (code) => {
      const match = catalog && findByCode(catalog, code);
      if (match) add(match.product, match.multiplier);
      else toast.error(t('picker.unknownCode', { code }));
    },
  });

  const close = async () => {
    if (dirty && !(await confirm({ title: t('form.discardTitle'), message: t('form.discardMessage'), confirmLabel: t('form.discard'), danger: true }))) return;
    onClose();
  };

  /** A second click in the same tick still sees the old state */
  const busy = useRef(false);

  const save = async (status: 'draft' | 'sent') => {
    if (busy.current || !canOrder) return;
    setSubmitted(true);
    const badLine = parsed.some((p) => !(p.quantity > 0) || !(p.cost >= 0));
    if (!supplierId || lines.length === 0 || badLine || !(taxAmount >= 0) || !(shippingAmount >= 0)) return;

    busy.current = true;
    setSaving(status);
    const data = {
      supplierId,
      status,
      expectedDeliveryDate: expected ? new Date(`${expected}T12:00:00`).toISOString() : undefined,
      notes: note,
      tax: taxAmount,
      shipping: shippingAmount,
      items: lines.map((l, i) => ({ productId: l.productId, quantityOrdered: parsed[i].quantity, unitCost: parsed[i].cost })),
    };
    try {
      const po = draft
        ? await PurchaseOrderService.updateDraft(draft.po.id, data)
        : (await PurchaseOrderService.createPurchaseOrder(workspaceId, { ...data, createdBy: signedInPerson()?.id })).po;
      const message = t(status === 'sent' ? 'toast.placed' : 'toast.draftSaved', { number: po.po_number });
      void logActivity(draft ? 'update' : 'create', 'purchase_order', `${message} (${supplier?.name ?? ''}, ${money(po.total)})`, po.id);
      toast.success(message);
      onSuccess(po.id);
    } catch (error) {
      console.error('Saving the purchase order failed:', error);
      toast.error(t('toast.saveFailed'));
      busy.current = false;
      setSaving(null);
    }
  };

  const noEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault(); };

  return (
    <Modal
      open
      size="xl"
      title={draft ? t('form.editTitle', { number: draft.po.po_number }) : t('form.newTitle')}
      onClose={() => void close()}
      onSubmit={() => void save('draft')}
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" onClick={() => void close()} disabled={Boolean(saving)}>{t('form.cancel')}</Button>
          <Button type="submit" loading={saving === 'draft'} disabled={Boolean(saving) || !canOrder}>{t('form.saveDraft')}</Button>
          <Button variant="primary" loading={saving === 'sent'} disabled={Boolean(saving) || !canOrder} onClick={() => void save('sent')}>{t('form.place')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Field
            label={t('form.supplier')}
            required
            error={submitted && !supplierId ? t('form.supplierMissing') : undefined}
            hint={suppliers && choices.length === 0 ? t('form.noSuppliers') : undefined}
          >
            <Select value={supplierId} onChange={(e) => change(() => setSupplierId(e.target.value))}>
              <option value="">{t('form.chooseSupplier')}</option>
              {choices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label={t('form.expected')} hint={leadTime !== undefined && !dateTyped ? t('form.fromLeadTime', { count: leadTime }) : undefined}>
            <Input type="date" value={expected} onChange={(e) => change(() => { setExpected(e.target.value); setDateTyped(true); })} />
          </Field>
        </div>

        <div>
          <ProductPicker catalog={catalog} onPick={add} added={onList} autoFocus={Boolean(presetSupplier) && !draft} />
          {submitted && lines.length === 0 && <p role="alert" className="mt-1.5 text-sm text-bad">{t('form.noLines')}</p>}
        </div>

        {suggestions.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warn-soft px-3 py-2 text-sm">
            <p className="min-w-0 flex-1 text-warn">
              {t('form.lowStock', { count: suggestions.length })}{' '}
              {suggestions.slice(0, 4).map((s) => `${s.product.name} (${formatNumber(s.suggestedQuantity, 3)})`).join(', ')}
              {suggestions.length > 4 && '…'}
            </p>
            <Button size="sm" onClick={addSuggested}>{t('form.addSuggested')}</Button>
          </div>
        )}

        {lines.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-ink-muted">
                  <th scope="col" className="h-10 px-3 text-left font-medium">{t('columns.product')}</th>
                  <th scope="col" className="w-28 px-3 text-right font-medium">{t('columns.quantity')}</th>
                  <th scope="col" className="w-48 px-3 text-right font-medium">{t('columns.unitCostNet')}</th>
                  <th scope="col" className="w-28 px-3 text-right font-medium">{t('columns.total')}</th>
                  <th scope="col" className="w-14"><span className="sr-only">{t('form.removeLine')}</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {lines.map((line, i) => (
                  <tr key={line.productId}>
                    <td className="px-3 py-1.5 text-ink">
                      {line.name}
                      {catalog?.products.some((p) => p.id === line.productId && p.hasVariants) && (
                        <p className="text-warn">{t('form.variantLine')}</p>
                      )}
                      {Number.isNaN(parsed[i].cost) && <p role="alert" className="text-bad">{t('form.badCost')}</p>}
                    </td>
                    <td className="px-3 py-1.5">
                      <Input
                        inputMode="decimal"
                        className="text-right"
                        aria-label={t('form.quantityOf', { name: line.name })}
                        aria-invalid={submitted && !(parsed[i].quantity > 0) ? true : undefined}
                        value={line.quantity}
                        onChange={(e) => update(line.productId, 'quantity', e.target.value)}
                        onFocus={(e) => e.target.select()}
                        onKeyDown={noEnter}
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <Input
                        inputMode="decimal"
                        className="text-right"
                        aria-label={t('form.costOf', { name: line.name })}
                        aria-invalid={!(parsed[i].cost >= 0) ? true : undefined}
                        value={line.cost}
                        onChange={(e) => update(line.productId, 'cost', e.target.value)}
                        onFocus={(e) => e.target.select()}
                        onKeyDown={noEnter}
                      />
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{Number.isNaN(parsed[i].cost) ? '–' : money(lineTotal(parsed[i].quantity || 0, parsed[i].cost))}</td>
                    <td className="px-2">
                      <IconButton icon={Trash2} tone="danger" label={t('form.removeNamed', { name: line.name })} onClick={() => change(() => setLines((list) => list.filter((l) => l.productId !== line.productId)))} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {submitted && parsed.some((p) => !(p.quantity > 0) || !(p.cost >= 0)) && (
              <p role="alert" className="border-t border-line px-3 py-2 text-sm text-bad">{t('form.badLine')}</p>
            )}
          </div>
        )}

        <div className="grid grid-cols-[1fr_20rem] gap-6">
          <Field label={t('form.note')} hint={t('form.noteHint')}>
            <Textarea rows={4} value={note} onChange={(e) => change(() => setNote(e.target.value))} />
          </Field>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-muted">{t('totals.subtotal')}</dt>
              <dd className="tabular-nums">{money(totals.subtotal)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt><label htmlFor="po-tax" className="text-ink-muted">{t('totals.tax')}</label></dt>
              <dd><Input id="po-tax" inputMode="decimal" className="w-32 text-right" placeholder="0" aria-invalid={!(taxAmount >= 0) ? true : undefined} value={tax} onChange={(e) => change(() => setTax(e.target.value))} onKeyDown={noEnter} /></dd>
            </div>
            {!(taxAmount >= 0) && <p role="alert" className="text-right text-bad">{t('form.badAmount')}</p>}
            {vatSuggestion > 0 && vatSuggestion !== taxAmount && (
              <div className="text-right">
                <button type="button" className="rounded text-accent-ink hover:underline" onClick={() => change(() => setTax(vatSuggestion.toFixed(2)))}>
                  {t('form.addVat', { rate: taxRate, amount: money(vatSuggestion) })}
                </button>
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <dt><label htmlFor="po-shipping" className="text-ink-muted">{t('totals.shipping')}</label></dt>
              <dd><Input id="po-shipping" inputMode="decimal" className="w-32 text-right" placeholder="0" aria-invalid={!(shippingAmount >= 0) ? true : undefined} value={shipping} onChange={(e) => change(() => setShipping(e.target.value))} onKeyDown={noEnter} /></dd>
            </div>
            {!(shippingAmount >= 0) && <p role="alert" className="text-right text-bad">{t('form.badAmount')}</p>}
            <div className="flex justify-between border-t border-line-strong pt-2 text-base font-semibold">
              <dt>{t('totals.total')}</dt>
              <dd className="tabular-nums">{money(totals.total)}</dd>
            </div>
          </dl>
        </div>
      </div>
    </Modal>
  );
}
