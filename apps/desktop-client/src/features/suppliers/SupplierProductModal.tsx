import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  SupplierService, logActivity, useSettingsStore, type LocalProductSupplier, type LocalSupplier,
} from '@pulse/core-logic';
import { Button, Field, Input, Modal } from '../../components/ui';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { usePermission } from '../../hooks/usePermission';
import { costText, findByCode, parseCost, parseQuantity, unitMoney, useCatalog, type CatalogProduct } from '../purchase-orders/catalog';
import { ProductPicker } from '../purchase-orders/ProductPicker';

interface SupplierProductModalProps {
  supplier: LocalSupplier;
  /** Set when an existing line is edited */
  existing?: { link: LocalProductSupplier; name: string };
  onClose: () => void;
}

export function SupplierProductModal({ supplier, existing, onClose }: SupplierProductModalProps) {
  const { t } = useTranslation('purchasing');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canManage = usePermission('suppliers.manage');
  const catalog = useCatalog(workspaceId, supplier.id);
  const [product, setProduct] = useState<{ id: string; name: string } | null>(
    existing ? { id: existing.link.product_id, name: existing.name } : null
  );
  const [price, setPrice] = useState(existing ? costText(existing.link.cost_price) : '');
  const [sku, setSku] = useState(existing?.link.supplier_sku ?? '');
  const [minimum, setMinimum] = useState(String(existing?.link.min_order_quantity ?? 1));
  const [preferred, setPreferred] = useState(existing?.link.is_preferred ?? false);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);

  const amount = parseCost(price);
  const moq = parseQuantity(minimum);

  /** The price filled in from the last pick: it follows the product, a typed one stays */
  const filled = useRef('');
  const choose = (picked: CatalogProduct) => {
    setProduct({ id: picked.id, name: picked.name });
    const own = costText(picked.cost);
    const previous = filled.current;
    filled.current = own;
    setPrice((current) => (current && current !== previous ? current : own));
  };

  useBarcodeScanner({
    enabled: !existing,
    onScan: (code) => {
      const match = catalog && findByCode(catalog, code);
      if (match) choose(match.product);
      else toast.error(t('picker.unknownCode', { code }));
    },
  });

  /** A second click in the same tick still sees the old state */
  const busy = useRef(false);

  const save = async () => {
    if (busy.current || !canManage) return;
    setSubmitted(true);
    if (!product || !(amount >= 0) || !(moq > 0)) return;
    busy.current = true;
    setSaving(true);
    try {
      await SupplierService.linkProductToSupplier(product.id, supplier.id, {
        cost_price: amount, supplier_sku: sku.trim() || undefined, min_order_quantity: moq, is_preferred: preferred,
      });
      const message = t('toast.linkSaved', { product: product.name, supplier: supplier.name });
      void logActivity('update', 'supplier', `${message} (${unitMoney(amount)})`, supplier.id);
      toast.success(message);
      onClose();
    } catch (error) {
      console.error('Saving the product link failed:', error);
      toast.error(t('toast.saveFailed'));
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="md"
      title={existing ? existing.name : t('link.addTitle')}
      description={supplier.name}
      onClose={onClose}
      onSubmit={() => void save()}
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>{t('form.cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canManage}>{existing ? t('supplierForm.save') : t('link.add')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {!existing && (
          <div>
            <ProductPicker catalog={catalog} onPick={choose} added={new Set(catalog?.products.filter((p) => p.linked).map((p) => p.id))} autoFocus />
            <p className="mt-2 text-sm font-medium text-ink" aria-live="polite">{product?.name}</p>
            {submitted && !product && <p role="alert" className="text-sm text-bad">{t('link.productMissing')}</p>}
          </div>
        )}
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('link.price')} required error={submitted && !(amount >= 0) ? t('link.badPrice') : undefined}>
            <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </Field>
          <Field label={t('columns.supplierCode')} hint={t('link.codeHint')}>
            <Input value={sku} onChange={(e) => setSku(e.target.value)} />
          </Field>
          <Field label={t('link.minimum')} error={submitted && !(moq > 0) ? t('link.badMinimum') : undefined}>
            <Input inputMode="decimal" value={minimum} onChange={(e) => setMinimum(e.target.value)} />
          </Field>
        </div>
        <label className="flex min-h-10 items-center gap-3 text-sm text-ink">
          <input type="checkbox" className="h-4 w-4 accent-accent" checked={preferred} onChange={(e) => setPreferred(e.target.checked)} />
          {t('link.preferred')}
        </label>
      </div>
    </Modal>
  );
}
