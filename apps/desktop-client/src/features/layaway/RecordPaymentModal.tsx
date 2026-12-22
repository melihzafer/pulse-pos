import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { LayawayService, logActivity, signedInPerson } from '@pulse/core-logic';
import { useBusiness } from '../../hooks/useBusiness';
import { usePermission } from '../../hooks/usePermission';
import { money } from '../../lib/format';
import { PaymentDialog, type Tender } from '../customers/PaymentDialog';
import { layawayError } from './errors';
import { printLayawaySlip } from './slip';

interface RecordPaymentModalProps {
  layawayId: string;
  onClose: () => void;
}

export const RecordPaymentModal: React.FC<RecordPaymentModalProps> = ({ layawayId, onClose }) => {
  const { t } = useTranslation('customers');
  const shop = useBusiness();
  const canSell = usePermission('pos.sell');
  const details = useLiveQuery(() => LayawayService.getLayawayOrderById(layawayId), [layawayId]);
  if (!canSell) return null;
  if (!details || details.order.status !== 'active') return null;
  const { order, customer } = details;

  const pay = async (amount: number, method: Tender, note: string) => {
    if (!canSell) return;
    const payment = await LayawayService.recordPayment(layawayId, amount, { method, notes: note || undefined, userId: signedInPerson()?.id });
    await logActivity('update', 'layaway', t('log.layawayPayment', { amount: money(amount), number: order.order_number, method: t(`pay.${method}`) }), layawayId);
    const after = await LayawayService.getLayawayOrderById(layawayId);
    toast.success(t(after?.order.status === 'completed' ? 'layaway.paidInFull' : 'layaway.paid', { amount: money(amount), number: order.order_number }), {
      action: after && { label: t('slip.print'), onClick: () => void printLayawaySlip({ ...after, shop, payment, t }) },
    });
    onClose();
  };

  return (
    <PaymentDialog
      title={t('layaway.takePayment')}
      description={[order.order_number, customer?.name].filter(Boolean).join(', ')}
      due={order.balance_due}
      onClose={onClose}
      onPay={pay}
      errorText={(e) => layawayError(e, t)}
    />
  );
};
