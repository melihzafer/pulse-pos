import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { StockTransferService, logActivity, signedInPerson, type TransferWithItems } from '@pulse/core-logic';
import { Button, confirm, Input, Modal } from '../../components/ui';
import { formatDateTime, formatNumber } from '../../lib/format';
import { useStaffNames } from '../reports/shared';
import { parseQuantity } from './quantity';
import { StatusBadge } from './StatusBadge';
import { transferMessage } from './transferMessage';

interface Props {
  transfer: TransferWithItems;
  nameOf: (locationId: string) => string;
  canTransfer: boolean;
  onClose: () => void;
}

export const TransferDialog: React.FC<Props> = ({ transfer, nameOf, canTransfer, onClose }) => {
  const { t } = useTranslation('settings');
  const staff = useStaffNames();
  const [receiving, setReceiving] = useState(false);
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [problem, setProblem] = useState('');
  const { status, transfer_number: number } = transfer;
  const waiting = status === 'requested' || status === 'approved';
  const arrived = status === 'received';

  const run = async (step: (userId: string) => Promise<void>, log: string, done: string) => {
    if (!canTransfer) return;
    const person = signedInPerson();
    if (running.current || !person) return;
    running.current = true;
    setBusy(true);
    setProblem('');
    try {
      await step(person.id);
      await logActivity('update', 'stock_transfer', log, transfer.id);
      toast.success(done);
      onClose();
    } catch (error) {
      setProblem(transferMessage(error, t));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const send = () => run(
    (userId) => StockTransferService.sendTransfer(transfer.id, userId),
    `Sent transfer ${number} to ${nameOf(transfer.to_location_id)}`,
    t('transfers.sentToast', { number }),
  );

  const textOf = (itemId: string, sent: number) => counted[itemId] ?? String(sent);
  const receive = () => {
    const received: Record<string, number> = {};
    for (const item of transfer.items) {
      const quantity = parseQuantity(textOf(item.id, item.quantity_approved));
      if (!(quantity >= 0 && quantity <= item.quantity_approved)) return setProblem(t('transfers.receiveInvalid', { name: item.product_name }));
      received[item.id] = quantity;
    }
    const short = transfer.items.some((i) => received[i.id] < i.quantity_approved);
    void run(
      (userId) => StockTransferService.receiveTransfer(transfer.id, userId, received),
      `Received transfer ${number} at ${nameOf(transfer.to_location_id)}${short ? ' with items missing' : ''}`,
      t('transfers.receivedToast', { number }),
    );
  };

  const cancel = async () => {
    if (!canTransfer) return;
    const ok = await confirm({
      title: t('transfers.cancelTitle', { number }),
      message: t(status === 'shipped' ? 'transfers.cancelShipped' : 'transfers.cancelWaiting', { name: nameOf(transfer.from_location_id) }),
      confirmLabel: t('transfers.cancelTransfer'),
      danger: true,
    });
    if (ok) {
      await run(
        (userId) => StockTransferService.cancelTransfer(transfer.id, userId),
        `Cancelled transfer ${number}`,
        t('transfers.cancelledToast', { number }),
      );
    }
  };

  const history = [
    [t('transfers.createdAt'), transfer.requested_date, staff.get(transfer.requested_by_user_id)],
    [t('transfers.sentAt'), transfer.shipped_date, staff.get(transfer.approved_by_user_id ?? '')],
    [t('transfers.receivedAt'), transfer.received_date, undefined],
  ] as const;

  return (
    <Modal
      open
      size="lg"
      title={t('transfers.titleOf', { number })}
      onClose={onClose}
      onSubmit={receiving ? receive : undefined}
      dismissible={!busy && !receiving}
      footer={
        <>
          {problem && <p role="alert" className="w-full text-sm text-bad">{problem}</p>}
          {receiving ? (
            <>
              <Button onClick={() => { setReceiving(false); setProblem(''); }} disabled={busy}>{t('back')}</Button>
              <Button type="submit" variant="primary" loading={busy}>{t('transfers.confirmReceipt')}</Button>
            </>
          ) : (
            <>
              {canTransfer && (waiting || status === 'shipped') && (
                <Button variant="danger-ghost" className="mr-auto" disabled={busy} onClick={cancel}>{t('transfers.cancelTransfer')}</Button>
              )}
              <Button onClick={onClose} disabled={busy}>{t('close')}</Button>
              {canTransfer && waiting && <Button variant="primary" loading={busy} onClick={send}>{t('transfers.send')}</Button>}
              {canTransfer && status === 'shipped' && <Button variant="primary" onClick={() => setReceiving(true)}>{t('transfers.receive')}</Button>}
            </>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium text-ink">{nameOf(transfer.from_location_id)}</span>
          <ArrowRight size={18} className="text-ink-faint" aria-label={t('transfers.to')} />
          <span className="font-medium text-ink">{nameOf(transfer.to_location_id)}</span>
          <StatusBadge status={status} />
        </div>
        <dl className="space-y-1 text-ink-muted">
          {history.filter(([, date]) => date).map(([label, date, who]) => (
            <div key={label} className="flex gap-2">
              <dt className="w-24 shrink-0">{label}</dt>
              <dd className="text-ink">{formatDateTime(date)}{who ? `, ${who}` : ''}</dd>
            </div>
          ))}
        </dl>
        {receiving && <p className="text-ink-muted">{t('transfers.receiveHint')}</p>}
        <table className="w-full">
          <thead>
            <tr className="border-b border-line text-ink-muted">
              <th scope="col" className="h-9 text-left font-medium">{t('transfers.product')}</th>
              <th scope="col" className="w-28 text-right font-medium">{t(waiting || status === 'cancelled' ? 'transfers.quantity' : 'transfers.sent')}</th>
              {(receiving || arrived) && <th scope="col" className="w-32 text-right font-medium">{t('transfers.received')}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {transfer.items.map((item, index) => {
              const missing = item.quantity_approved - item.quantity_received;
              return (
                <tr key={item.id}>
                  <td className="h-11 text-ink">{item.product_name}</td>
                  <td className="text-right tabular-nums text-ink">{formatNumber(waiting || status === 'cancelled' ? item.quantity_requested : item.quantity_approved, 3)}</td>
                  {receiving && (
                    <td className="py-1.5 pl-3">
                      <Input
                        className="text-right tabular-nums"
                        inputMode="decimal"
                        data-autofocus={index === 0 || undefined}
                        autoFocus={index === 0}
                        aria-label={t('transfers.receivedOf', { name: item.product_name })}
                        value={textOf(item.id, item.quantity_approved)}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => { setProblem(''); setCounted((c) => ({ ...c, [item.id]: e.target.value })); }}
                      />
                    </td>
                  )}
                  {arrived && (
                    <td className="text-right tabular-nums text-ink">
                      {formatNumber(item.quantity_received, 3)}
                      {missing > 0 && <span className="block text-bad">{t('transfers.missing', { amount: formatNumber(missing, 3) })}</span>}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {transfer.notes && (
          <p className="text-ink-muted">{t('transfers.notes')}: <span className="text-ink">{transfer.notes}</span></p>
        )}
      </div>
    </Modal>
  );
};
