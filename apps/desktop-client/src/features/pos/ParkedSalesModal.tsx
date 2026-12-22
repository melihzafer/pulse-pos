import React, { useState } from 'react';
import { PauseCircle, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db, cartTotal, logActivity, useAuthStore, type ParkedSale } from '@pulse/core-logic';
import { Button, confirm, EmptyState, IconButton, Modal, SkeletonRows } from '../../components/ui';
import { formatDate, formatNumber, formatTime, money, toDateInput } from '../../lib/format';

interface ParkedSalesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRestore: (sale: ParkedSale) => Promise<void>;
}

export const ParkedSalesModal: React.FC<ParkedSalesModalProps> = ({ isOpen, onClose, onRestore }) => {
  const { t } = useTranslation('pos');
  const canPark = useAuthStore((s) => s.hasPermission('pos.park_sale'));
  const [busy, setBusy] = useState<string | null>(null);
  const sales = useLiveQuery(async () => {
    const parked = await db.parked_sales.orderBy('parked_at').reverse().toArray();
    const customers = await db.customers.bulkGet(parked.map((s) => s.customer_id ?? ''));
    return parked.map((sale, i) => ({ sale, customer: customers[i]?.name }));
  }, []);

  const restore = async (sale: ParkedSale) => {
    if (!canPark) return;
    setBusy(sale.id);
    try {
      await onRestore(sale);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (sale: ParkedSale) => {
    if (!canPark) return;
    const total = money(cartTotal(sale.items));
    const sure = await confirm({
      title: t('parked.deleteTitle'),
      message: t('parked.deleteMessage', { total, time: formatTime(sale.parked_at) }),
      confirmLabel: t('parked.deleteConfirm'),
      danger: true,
    });
    if (!sure) return;
    await db.parked_sales.delete(sale.id);
    toast.success(t('parked.deleted'), { position: 'bottom-left' });
    void logActivity('delete', 'parked_sale', `Deleted a parked sale of ${total}`, sale.id);
  };

  const when = (iso: string) =>
    toDateInput(new Date(iso)) === toDateInput() ? formatTime(iso) : `${formatDate(iso)}, ${formatTime(iso)}`;

  return (
    <Modal open={isOpen} onClose={onClose} title={t('parked.title')} size="md" flush>
      {sales === undefined ? (
        <SkeletonRows rows={3} />
      ) : sales.length === 0 ? (
        <EmptyState icon={PauseCircle} title={t('parked.empty')} hint={t('parked.emptyHint')} />
      ) : (
        <ul className="divide-y divide-line">
          {sales.map(({ sale, customer }) => (
            <li key={sale.id} className="flex items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="truncate text-base font-medium">
                    <span className="tabular-nums">{when(sale.parked_at)}</span>
                    {customer && <span className="ml-3">{customer}</span>}
                  </p>
                  <p className="shrink-0 text-base font-semibold tabular-nums">{money(cartTotal(sale.items))}</p>
                </div>
                {sale.note && <p className="truncate text-sm text-ink" title={sale.note}>{sale.note}</p>}
                <p className="line-clamp-2 text-sm text-ink-muted">
                  {sale.items.map((i) => `${formatNumber(i.quantity, 3)} × ${i.product.name}${i.variant ? ` (${i.variant.name})` : ''}`).join(', ')}
                </p>
              </div>
              <Button size="lg" data-autofocus={sale.id === sales[0].sale.id || undefined} loading={busy === sale.id} disabled={busy !== null || !canPark} onClick={() => void restore(sale)}>
                {t('parked.restore')}
              </Button>
              <IconButton icon={Trash2} tone="danger" size="lg" label={t('parked.delete')} disabled={busy !== null || !canPark} onClick={() => void remove(sale)} />
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
};
