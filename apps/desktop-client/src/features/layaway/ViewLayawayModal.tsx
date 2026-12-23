import React, { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { Check, Banknote, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { LayawayService, logActivity, roundMoney, signedInPerson, sumMoney, type LayawayOrder, type LayawayOrderItem } from '@pulse/core-logic';
import { Badge, Button, DataTable, IconButton, Modal, SkeletonRows, StatStrip, Switch, type Column } from '../../components/ui';
import { useBusiness } from '../../hooks/useBusiness';
import { usePermission } from '../../hooks/usePermission';
import { formatDate, formatDateTime, formatNumber, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { TenderChoice, type Tender } from '../customers/PaymentDialog';
import { layawayError } from './errors';
import { printLayawaySlip } from './slip';

interface ViewLayawayModalProps {
  layawayId: string;
  onClose: () => void;
  onRecordPayment: () => void;
  onNavigate?: ScreenProps['onNavigate'];
}

interface MoneyLine {
  id: string;
  date: string;
  method: string;
  note?: string;
  amount: number;
  paymentIndex?: number;
}

export const ViewLayawayModal: React.FC<ViewLayawayModalProps> = ({ layawayId, onClose, onRecordPayment, onNavigate }) => {
  const { t } = useTranslation('customers');
  const shop = useBusiness();
  const canCancel = usePermission('pos.refund');
  const canSell = usePermission('pos.sell');
  const canViewCustomer = usePermission('customers.view');
  const [cancelling, setCancelling] = useState(false);
  const [completing, setCompleting] = useState(false);
  const completingNow = useRef(false);
  const details = useLiveQuery(() => LayawayService.getLayawayOrderById(layawayId), [layawayId]);

  // The dialog opens on a loading skeleton, so the main button is focused once it exists
  const payButton = useRef<HTMLButtonElement>(null);
  const loadedId = details?.order.id;
  useEffect(() => { payButton.current?.focus(); }, [loadedId]);

  if (!details) {
    return (
      <Modal open size="lg" title={t('layaway.title')} onClose={onClose}>
        {details === null ? <p className="text-sm text-ink-muted">{t('error.NOT_FOUND')}</p> : <SkeletonRows rows={4} className="!p-0" />}
      </Modal>
    );
  }

  const { order, items, payments, refunds, customer } = details;
  const active = order.status === 'active';
  const paid = order.total - order.balance_due;
  const lines: MoneyLine[] = [
    ...payments.map((p, i) => ({ id: p.id, date: p.payment_date, method: p.payment_method ?? 'cash', note: p.notes, amount: p.amount, paymentIndex: i })),
    ...refunds.map((r) => ({ id: r.id, date: r.created_at, method: r.method ?? 'cash', note: t('layaway.refund'), amount: -r.amount })),
  ];

  const complete = async () => {
    if (!canSell || completingNow.current) return;
    completingNow.current = true;
    setCompleting(true);
    try {
      await LayawayService.completeLayaway(order.id);
      await logActivity('update', 'layaway', t('log.layawayCompleted', { number: order.order_number }), order.id);
      toast.success(t('layaway.completed', { number: order.order_number }));
    } catch (error) {
      console.error('Layaway was not completed:', error);
      toast.error(layawayError(error, t));
    } finally {
      completingNow.current = false;
      setCompleting(false);
    }
  };

  const itemColumns: Column<LayawayOrderItem>[] = [
    { key: 'name', header: t('layaway.product'), className: 'w-full', cell: (i) => i.product_name },
    { key: 'qty', header: t('layaway.quantity'), align: 'right', cell: (i) => formatNumber(i.quantity, 2) },
    { key: 'price', header: t('layaway.price'), align: 'right', cell: (i) => money(i.unit_price) },
    { key: 'sum', header: t('layaway.total'), align: 'right', cell: (i) => money(i.subtotal) },
  ];
  const moneyColumns: Column<MoneyLine>[] = [
    { key: 'date', header: t('profile.date'), className: 'whitespace-nowrap', cell: (l) => formatDateTime(l.date) },
    { key: 'method', header: t('pay.method'), cell: (l) => t(`pay.${l.method}`) },
    { key: 'note', header: t('pay.note'), className: 'w-full max-w-0', cell: (l) => <div className="truncate" title={l.note}>{l.note}</div> },
    { key: 'amount', header: t('profile.amount'), align: 'right', cell: (l) => (l.amount < 0 ? `−${money(-l.amount)}` : money(l.amount)) },
  ];

  return (
    <>
      <Modal
        open
        size="lg"
        title={t('layaway.titleNumber', { number: order.order_number })}
        description={t('layaway.createdOn', { date: formatDate(order.created_at) })}
        onClose={onClose}
        footer={
          <>
            {active && canCancel && <Button variant="danger-ghost" className="mr-auto" onClick={() => setCancelling(true)}>{t('layaway.cancel')}</Button>}
            <Button icon={Printer} onClick={() => void printLayawaySlip({ order, items, refunds, customer, shop, t })}>{t('slip.print')}</Button>
            {active && canSell && order.balance_due > 0 && <Button ref={payButton} data-autofocus variant="primary" icon={Banknote} onClick={onRecordPayment}>{t('layaway.takePayment')}</Button>}
            {active && canSell && order.balance_due <= 0 && <Button variant="primary" icon={Check} loading={completing} onClick={complete}>{t('layaway.complete')}</Button>}
          </>
        }
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">
              {customer && canViewCustomer && onNavigate
                ? <button type="button" className="rounded text-base font-semibold text-accent-ink hover:underline" onClick={() => onNavigate('customers', { id: customer.id })}>{customer.name}</button>
                : <span className="text-base font-semibold">{customer?.name}</span>}
              {customer?.phone && <span className="ml-3 text-ink-muted">{customer.phone}</span>}
            </p>
            <Badge tone={active ? 'accent' : order.status === 'completed' ? 'good' : 'neutral'}>{t(`layaway.state.${order.status}`)}</Badge>
          </div>

          <StatStrip
            stats={[
              { label: t('layaway.total'), value: money(order.total), hint: t('layaway.vatOf', { amount: money(order.tax) }) },
              { label: t('layaway.paidSoFar'), value: money(paid), hint: order.status === 'cancelled' ? t('layaway.kept', { amount: money(roundMoney(paid - sumMoney(refunds.map((r) => r.amount)))) }) : undefined },
              { label: t('layaway.left'), value: money(order.status === 'cancelled' ? 0 : order.balance_due), tone: active && order.balance_due > 0 ? 'warn' : 'neutral' },
            ]}
          />

          {items.length > 0 && (
            <div className="rounded-lg border border-line">
              <DataTable columns={itemColumns} rows={items} rowKey={(i) => i.id} empty={null} caption={t('layaway.items')} />
            </div>
          )}

          <div>
            <h3 className="mb-2 text-sm font-semibold">{t('layaway.payments')}</h3>
            <div className="rounded-lg border border-line">
              <DataTable
                columns={moneyColumns}
                rows={lines}
                rowKey={(l) => l.id}
                actions={(l) => (l.paymentIndex === undefined
                  ? <span className="h-8 w-8" />
                  : <IconButton size="sm" icon={Printer} label={t('slip.print')} onClick={() => void printLayawaySlip({ order, items, refunds, customer, shop, payment: payments[l.paymentIndex ?? 0], t })} />)}
                empty={<p className="px-4 py-3 text-sm text-ink-muted">{t('layaway.noPayments')}</p>}
              />
            </div>
          </div>

          {order.notes && (
            <div>
              <h3 className="mb-1 text-sm font-semibold">{t('layaway.note')}</h3>
              <p className="whitespace-pre-wrap text-sm text-ink-muted">{order.notes}</p>
            </div>
          )}
        </div>
      </Modal>
      {cancelling && canCancel && <CancelDialog order={order} shop={shop} onClose={() => setCancelling(false)} />}
    </>
  );
};

const CancelDialog: React.FC<{ order: LayawayOrder; shop: ReturnType<typeof useBusiness>; onClose: () => void }> = ({ order, shop, onClose }) => {
  const { t } = useTranslation('customers');
  const canCancel = usePermission('pos.refund');
  const [keepFee, setKeepFee] = useState(order.restocking_fee_percent > 0);
  const [method, setMethod] = useState<Tender>('cash');
  const [saving, setSaving] = useState(false);
  const { paid, fee, refund } = LayawayService.cancellation(order, keepFee);
  const busy = useRef(false);

  const cancel = async () => {
    if (!canCancel || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const result = await LayawayService.cancelLayaway(order.id, { applyRestockingFee: keepFee, refundMethod: method, userId: signedInPerson()?.id });
      await logActivity('refund', 'layaway', t('log.layawayCancelled', { number: order.order_number, refund: money(result.refundAmount), fee: money(result.fee) }), order.id);
      const after = await LayawayService.getLayawayOrderById(order.id);
      toast.success(t('layaway.cancelled', { number: order.order_number, amount: money(result.refundAmount) }), {
        action: after && { label: t('slip.print'), onClick: () => void printLayawaySlip({ ...after, shop, t }) },
      });
      onClose();
    } catch (error) {
      console.error('Layaway was not cancelled:', error);
      toast.error(layawayError(error, t));
      busy.current = false;
      setSaving(false);
    }
  };

  const row = (label: string, value: string, strong = false) => (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={strong ? 'font-semibold' : 'text-ink-muted'}>{label}</dt>
      <dd className={strong ? 'text-2xl font-semibold tabular-nums' : 'tabular-nums'}>{value}</dd>
    </div>
  );

  return (
    <Modal
      open
      size="sm"
      title={t('layaway.cancelTitle', { number: order.order_number })}
      description={t('layaway.cancelExplain')}
      onClose={onClose}
      dismissible={!saving}
      footer={
        <>
          <Button data-autofocus onClick={onClose} disabled={saving}>{t('layaway.keep')}</Button>
          <Button variant="danger" loading={saving} onClick={cancel}>{t('layaway.cancel')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {order.restocking_fee_percent > 0 && paid > 0 && (
          <Switch checked={keepFee} onChange={setKeepFee} label={t('layaway.keepFee', { percent: order.restocking_fee_percent })} disabled={saving} />
        )}
        <dl className="space-y-1.5 text-sm">
          {row(t('layaway.paidSoFar'), money(paid))}
          {row(t('layaway.fee'), money(fee))}
          {row(t('layaway.giveBack'), money(refund), true)}
        </dl>
        {refund > 0 && <TenderChoice value={method} onChange={setMethod} />}
      </div>
    </Modal>
  );
};
