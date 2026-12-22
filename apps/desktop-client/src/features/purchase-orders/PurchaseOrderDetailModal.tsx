import { useState } from 'react';
import { Pencil, Printer } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { PurchaseOrderService, db, orderProgress, splitOrderNotes } from '@pulse/core-logic';
import { Badge, Button, Modal, SkeletonRows } from '../../components/ui';
import { useBusiness } from '../../hooks/useBusiness';
import { usePermission } from '../../hooks/usePermission';
import { formatDate, formatNumber, money } from '../../lib/format';
import { unitMoney } from './catalog';
import { orderActions } from './orderActions';
import { displayState, isAwaiting, isOverdue, StatusBadge } from './orderStatus';
import { printOrder } from './printOrder';

interface PurchaseOrderDetailModalProps {
  orderId: string;
  onClose: () => void;
  onEdit: () => void;
  onReceive: () => void;
  onOpenSupplier?: (supplierId: string) => void;
}

export function PurchaseOrderDetailModal({ orderId, onClose, onEdit, onReceive, onOpenSupplier }: PurchaseOrderDetailModalProps) {
  const { t } = useTranslation('purchasing');
  const canOrder = usePermission('suppliers.orders');
  const shop = useBusiness();
  const [busy, setBusy] = useState(false);

  const data = useLiveQuery(async () => {
    const order = await PurchaseOrderService.getPurchaseOrderById(orderId);
    if (!order) return null;
    const links = await db.product_suppliers.where('supplier_id').equals(order.po.supplier_id).filter((l) => !l._deleted).toArray();
    return { ...order, codes: new Map(links.flatMap((l) => (l.supplier_sku ? [[l.product_id, l.supplier_sku] as const] : []))) };
  }, [orderId]);

  if (!data) {
    return (
      <Modal open size="lg" title={t('detail.title')} onClose={onClose}>
        {data === null ? <p className="text-sm text-ink-muted">{t('detail.missing')}</p> : <SkeletonRows rows={4} />}
      </Modal>
    );
  }

  const { po, items, supplier } = data;
  const progress = orderProgress(items);
  const state = displayState(po.status, progress.received);
  const notes = splitOrderNotes(po.notes);
  const awaiting = isAwaiting(state);

  const run = async (action: () => Promise<boolean>, closeAfter = false) => {
    if (busy || !canOrder) return;
    setBusy(true);
    if ((await action()) && closeAfter) onClose();
    setBusy(false);
  };

  const facts: Array<[string, React.ReactNode]> = [
    [state === 'draft' ? t('detail.created') : t('columns.ordered'), formatDate(po.order_date)],
    [t('columns.expected'), (
      <>
        {formatDate(po.expected_delivery_date)}
        {isOverdue(po, state) && <Badge tone="bad" className="ml-2">{t('list.overdue')}</Badge>}
      </>
    )],
    ...(po.actual_delivery_date ? [[t('detail.delivered'), formatDate(po.actual_delivery_date)] as [string, React.ReactNode]] : []),
    [t('suppliers.columns.phone'), supplier?.phone || '–'],
    [t('suppliers.columns.email'), supplier?.email || '–'],
  ];

  return (
    <Modal
      open
      size="xl"
      title={po.po_number}
      onClose={onClose}
      footer={
        <>
          {canOrder && (
            <div className="mr-auto flex gap-2">
              {state === 'draft' && <Button variant="danger-ghost" disabled={busy} onClick={() => void run(() => orderActions.remove(po, t), true)}>{t('delete.action')}</Button>}
              {(state === 'sent' || state === 'confirmed' || state === 'unknown') && (
                <Button variant="danger-ghost" disabled={busy} onClick={() => void run(() => orderActions.cancel(po, t))}>{t('cancel.action')}</Button>
              )}
              {state === 'partial' && <Button variant="danger-ghost" disabled={busy} onClick={() => void run(() => orderActions.close(po, progress.open, t))}>{t('close.action')}</Button>}
            </div>
          )}
          <Button icon={Printer} onClick={() => void printOrder({ po, items, supplier, codes: data.codes, shop }, t)}>{t('detail.print')}</Button>
          {canOrder && state === 'draft' && (
            <>
              <Button icon={Pencil} onClick={onEdit}>{t('detail.edit')}</Button>
              <Button variant="primary" disabled={busy} onClick={() => void run(() => orderActions.place(po, t))}>{t('form.place')}</Button>
            </>
          )}
          {canOrder && state === 'sent' && <Button disabled={busy} onClick={() => void run(() => orderActions.confirmed(po, t))}>{t('detail.markConfirmed')}</Button>}
          {canOrder && awaiting && <Button variant="primary" data-autofocus onClick={onReceive}>{t('detail.receive')}</Button>}
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge state={state} />
          {onOpenSupplier && supplier ? (
            <button type="button" className="rounded font-medium text-accent-ink hover:underline" onClick={() => onOpenSupplier(supplier.id)}>{supplier.name}</button>
          ) : (
            <span className="font-medium">{supplier?.name ?? t('list.unknownSupplier')}</span>
          )}
          {state === 'partial' && <span className="text-sm text-ink-muted">{t('detail.progress', { received: formatNumber(progress.received, 3), ordered: formatNumber(progress.ordered, 3) })}</span>}
        </div>

        <dl className="flex flex-wrap gap-x-10 gap-y-3 text-sm">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-ink-faint">{label}</dt>
              <dd className="mt-0.5 text-ink">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-ink-muted">
                <th scope="col" className="h-10 px-3 text-left font-medium">{t('columns.product')}</th>
                <th scope="col" className="px-3 text-right font-medium">{t('columns.orderedQty')}</th>
                <th scope="col" className="px-3 text-right font-medium">{t('columns.received')}</th>
                <th scope="col" className="px-3 text-right font-medium">{t('columns.open')}</th>
                <th scope="col" className="px-3 text-right font-medium">{t('columns.unitCostNet')}</th>
                <th scope="col" className="px-3 text-right font-medium">{t('columns.total')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((item) => {
                const open = Math.max(0, Math.round((item.quantity_ordered - item.quantity_received) * 1000) / 1000);
                return (
                  <tr key={item.id}>
                    <td className="h-11 px-3 py-2">{item.product_name}</td>
                    <td className="px-3 text-right tabular-nums">{formatNumber(item.quantity_ordered, 3)}</td>
                    <td className="px-3 text-right tabular-nums">{formatNumber(item.quantity_received, 3)}</td>
                    <td className={open > 0 && state === 'partial' ? 'px-3 text-right tabular-nums text-warn' : 'px-3 text-right tabular-nums'}>
                      {state === 'received' || state === 'cancelled' || open === 0 ? '–' : formatNumber(open, 3)}
                    </td>
                    <td className="px-3 text-right tabular-nums">{unitMoney(item.unit_cost)}</td>
                    <td className="px-3 text-right tabular-nums">{money(item.total_cost)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <dl className="ml-auto w-72 space-y-1 text-sm">
          {([[t('totals.subtotal'), po.subtotal], [t('totals.tax'), po.tax], [t('totals.shipping'), po.shipping]] as const).map(([label, value]) => (
            <div key={label} className="flex justify-between">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="tabular-nums">{money(value)}</dd>
            </div>
          ))}
          <div className="flex justify-between border-t border-line-strong pt-1.5 text-base font-semibold">
            <dt>{t('totals.total')}</dt>
            <dd className="tabular-nums">{money(po.total)}</dd>
          </div>
        </dl>

        {notes.order && (
          <div className="text-sm">
            <h3 className="font-medium text-ink">{t('form.note')}</h3>
            <p className="mt-1 whitespace-pre-wrap text-ink-muted">{notes.order}</p>
          </div>
        )}
        {notes.received.length > 0 && (
          <div className="text-sm">
            <h3 className="font-medium text-ink">{t('detail.deliveryNotes')}</h3>
            <ul className="mt-1 space-y-0.5 text-ink-muted">{notes.received.map((line, i) => <li key={i}>{line}</li>)}</ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
