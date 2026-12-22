import { useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import {
  PurchaseOrderService, SupplierService, db, orderProgress, useSettingsStore, type LocalProductSupplier, type LocalSupplier,
} from '@pulse/core-logic';
import { Badge, Button, confirm, IconButton, Modal } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { formatDate, formatNumber, money } from '../../lib/format';
import { unitMoney } from '../purchase-orders/catalog';
import { displayState, StatusBadge } from '../purchase-orders/orderStatus';
import { removeSupplier, setSupplierActive, unlinkProduct } from './supplierActions';
import { SupplierProductModal } from './SupplierProductModal';
import { leadText, termsText } from './supplierText';

interface SupplierDetailModalProps {
  supplier: LocalSupplier;
  onClose: () => void;
  onEdit: () => void;
  onNewOrder: () => void;
  onOpenOrder: (orderId: string) => void;
}

export function SupplierDetailModal({ supplier, onClose, onEdit, onNewOrder, onOpenOrder }: SupplierDetailModalProps) {
  const { t } = useTranslation('purchasing');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canManage = usePermission('suppliers.manage');
  const canOrder = usePermission('suppliers.orders');
  /** The product line being added or edited. It replaces this dialog while open. */
  const [link, setLink] = useState<{ existing?: { link: LocalProductSupplier; name: string } } | null>(null);
  const [busy, setBusy] = useState(false);

  const data = useLiveQuery(async () => {
    const [products, orders, usage] = await Promise.all([
      SupplierService.getProductsForSupplier(supplier.id),
      PurchaseOrderService.getPurchaseOrders(workspaceId, { supplierId: supplier.id }),
      SupplierService.getSupplierUsage(supplier.id),
    ]);
    const items = await db.purchase_order_items.where('po_id').anyOf(orders.map((o) => o.id)).filter((i) => !i._deleted).toArray();
    const variants = await db.product_variants.where('product_id').anyOf(products.map((p) => p.product.id))
      .filter((v) => !v._deleted && v.is_active).toArray();
    return {
      products: products
        .map((row) => {
          const own = variants.filter((v) => v.product_id === row.product.id);
          const levels = own.length ? own : [row.product];
          return {
            ...row,
            stock: levels.reduce((sum, v) => sum + v.stock_quantity, 0),
            low: levels.some((v) => v.stock_quantity <= (v.min_stock_level ?? 5)),
          };
        })
        .sort((a, b) => a.product.name.localeCompare(b.product.name)),
      orders: orders.map((po) => ({ po, state: displayState(po.status, orderProgress(items.filter((i) => i.po_id === po.id)).received) })),
      unused: usage.orders + usage.products + usage.batches === 0,
    };
  }, [supplier.id, workspaceId]);

  if (link) return <SupplierProductModal supplier={supplier} existing={link.existing} onClose={() => setLink(null)} />;

  const run = async (action: () => Promise<boolean>, closeAfter = false) => {
    if (busy) return;
    setBusy(true);
    if ((await action()) && closeAfter) onClose();
    setBusy(false);
  };

  const unlink = async (row: LocalProductSupplier, name: string) => {
    if (await confirm({ title: t('link.removeTitle'), message: t('link.removeMessage', { product: name, supplier: supplier.name }), confirmLabel: t('link.remove'), danger: true })) {
      await unlinkProduct(row, name, supplier, t);
    }
  };

  const facts: Array<[string, string]> = [
    [t('suppliers.columns.contact'), supplier.contact_person || '–'],
    [t('suppliers.columns.phone'), supplier.phone || '–'],
    [t('suppliers.columns.email'), supplier.email || '–'],
    [t('supplierForm.address'), supplier.address || '–'],
    [t('suppliers.columns.terms'), termsText(supplier.payment_terms, t)],
    [t('suppliers.columns.lead'), leadText(supplier.lead_time_days, t)],
  ];

  return (
    <Modal
      open
      size="xl"
      title={supplier.name}
      onClose={onClose}
      footer={
        <>
          {canManage && (
            <div className="mr-auto flex gap-2">
              {data?.unused && <Button variant="danger-ghost" disabled={busy} onClick={() => void run(() => removeSupplier(supplier, t), true)}>{t('suppliers.delete')}</Button>}
              <Button variant="ghost" disabled={busy} onClick={() => void run(() => setSupplierActive(supplier, !supplier.is_active, t))}>
                {supplier.is_active ? t('suppliers.deactivate') : t('suppliers.reactivate')}
              </Button>
            </div>
          )}
          {canManage && <Button icon={Pencil} onClick={onEdit}>{t('suppliers.edit')}</Button>}
          {canOrder && supplier.is_active && <Button variant="primary" data-autofocus onClick={onNewOrder}>{t('list.new')}</Button>}
        </>
      }
    >
      <div className="space-y-5">
        {!supplier.is_active && <Badge>{t('suppliers.inactive')}</Badge>}
        <dl className="grid grid-cols-3 gap-x-6 gap-y-3 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-ink-faint">{label}</dt>
              <dd className="mt-0.5 break-words text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        {supplier.notes && <p className="whitespace-pre-wrap text-sm text-ink-muted">{supplier.notes}</p>}

        <section>
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="text-base font-semibold">{t('detail.products')}</h3>
            {canManage && <Button size="sm" icon={Plus} onClick={() => setLink({})}>{t('link.add')}</Button>}
          </div>
          {data?.products.length === 0 && <p className="rounded-lg bg-surface-sunken px-3 py-3 text-sm text-ink-muted">{t('detail.noProducts')}</p>}
          {Boolean(data?.products.length) && (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-ink-muted">
                    <th scope="col" className="h-10 px-3 text-left font-medium">{t('columns.product')}</th>
                    <th scope="col" className="px-3 text-left font-medium">{t('columns.supplierCode')}</th>
                    <th scope="col" className="px-3 text-right font-medium">{t('link.price')}</th>
                    <th scope="col" className="px-3 text-right font-medium">{t('link.minimum')}</th>
                    <th scope="col" className="px-3 text-right font-medium">{t('columns.stock')}</th>
                    {canManage && <th scope="col" className="w-0 px-3"><span className="sr-only">{t('suppliers.actions')}</span></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data?.products.map(({ product, supplierProduct, stock, low }) => (
                    <tr key={supplierProduct.id}>
                      <td className="h-11 px-3 py-1">
                        <span className="mr-2">{product.name}</span>
                        {supplierProduct.is_preferred && <Badge tone="accent">{t('link.preferredBadge')}</Badge>}
                      </td>
                      <td className="px-3">{supplierProduct.supplier_sku || '–'}</td>
                      <td className="px-3 text-right tabular-nums">{unitMoney(supplierProduct.cost_price)}</td>
                      <td className="px-3 text-right tabular-nums">{formatNumber(supplierProduct.min_order_quantity ?? 1, 3)}</td>
                      <td className={low ? 'px-3 text-right tabular-nums text-warn' : 'px-3 text-right tabular-nums'}>
                        {formatNumber(stock, 3)}
                      </td>
                      {canManage && (
                        <td className="px-2">
                          <div className="flex justify-end">
                            <IconButton size="sm" icon={Pencil} label={t('link.editNamed', { name: product.name })} onClick={() => setLink({ existing: { link: supplierProduct, name: product.name } })} />
                            <IconButton size="sm" icon={X} tone="danger" label={t('link.removeNamed', { name: product.name })} onClick={() => void unlink(supplierProduct, product.name)} />
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section>
          <h3 className="mb-2 text-base font-semibold">{t('detail.orders')}</h3>
          {data?.orders.length === 0 && <p className="rounded-lg bg-surface-sunken px-3 py-3 text-sm text-ink-muted">{t('detail.noOrders')}</p>}
          {Boolean(data?.orders.length) && (
            <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
              {data?.orders.map(({ po, state }) => (
                <li key={po.id}>
                  <button
                    type="button"
                    disabled={!canOrder}
                    onClick={() => onOpenOrder(po.id)}
                    className="grid min-h-11 w-full grid-cols-[6rem_8rem_1fr_7rem] items-center gap-3 px-3 text-left text-sm enabled:hover:bg-surface-sunken focus-visible:outline-offset-[-2px]"
                  >
                    <span className="font-medium">{po.po_number}</span>
                    <span className="text-ink-muted">{formatDate(po.order_date)}</span>
                    <span><StatusBadge state={state} /></span>
                    <span className="text-right tabular-nums">{money(po.total)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}
