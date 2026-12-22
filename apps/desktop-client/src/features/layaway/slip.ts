import type { TFunction } from 'i18next';
import { roundMoney, sumMoney, type CashTransaction, type Customer, type LayawayOrder, type LayawayOrderItem, type LayawayPayment, type WorkspaceSettings } from '@pulse/core-logic';
import { formatDate, formatDateTime, formatNumber, money } from '../../lib/format';
import { printSlip } from '../customers/slip';

interface LayawaySlip {
  order: LayawayOrder;
  items: LayawayOrderItem[];
  /** Money already given back, for a cancelled order */
  refunds: CashTransaction[];
  customer?: Customer;
  shop: Partial<WorkspaceSettings>;
  /** The payment the paper is for. Without it the paper shows where the order stands. */
  payment?: LayawayPayment;
  t: TFunction;
}

/** How the order stands: what is left to pay, or what became of the money after a cancellation */
function standing(order: LayawayOrder, refunds: CashTransaction[], t: TFunction): Array<[string, string]> {
  const paid = roundMoney(order.total - order.balance_due);
  if (order.status !== 'cancelled') return [[t('layaway.paidSoFar'), money(paid)], [t('layaway.left'), money(order.balance_due)]];
  const refunded = sumMoney(refunds.map((r) => r.amount));
  return [
    [t('layaway.paidSoFar'), money(paid)],
    [t('slip.cancelledOn'), formatDate(order.cancelled_at)],
    [t('slip.refunded'), money(refunded)],
    [t('layaway.fee'), money(roundMoney(paid - refunded))],
  ];
}

export const printLayawaySlip = ({ order, items, refunds, customer, shop, payment, t }: LayawaySlip) => printSlip({
  title: t('slip.layaway', { number: order.order_number }),
  shop,
  rows: [
    [t('slip.customer'), customer?.name ?? ''],
    null,
    ...items.map((i): [string, string] => [`${formatNumber(i.quantity, 2)} × ${i.product_name}`, money(i.subtotal)]),
    null,
    [t('layaway.total'), money(order.total)],
    [t('layaway.vatIncluded'), money(order.tax)],
    ...(payment
      ? ([[t('slip.paidNow'), money(payment.amount)], [t('pay.method'), t(`pay.${payment.payment_method ?? 'cash'}`)], [t('profile.date'), formatDateTime(payment.payment_date)]] as Array<[string, string]>)
      : []),
    ...standing(order, refunds, t),
  ],
  footer: order.status === 'active' ? t('slip.keep') : undefined,
});
