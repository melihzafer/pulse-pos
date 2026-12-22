import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FileDown, Printer, Undo2 } from 'lucide-react';
import {
  db, eurToBgn, formatMoney, ReturnService, roundMoney, salePayments, sumMoney, useAuthStore, useSettingsStore,
} from '@pulse/core-logic';
import { Badge, Button, EmptyState, Modal, SkeletonRows } from '../../components/ui';
import { formatDateTime, formatNumber, money } from '../../lib/format';
import { printReceipt, saveReceiptPdf, type PrintResult } from '../../lib/print';
import { lineTotal, saleNumber, saleState, withItems } from '../reports/data';
import { LoadError, useLoaded, useStaffNames } from '../reports/shared';
import { STATE_TONE } from './labels';
import { RefundDialog } from './RefundDialog';

const Line: React.FC<{ label: string; value: string; strong?: boolean }> = ({ label, value, strong }) => (
  <div className={`flex justify-between gap-6 ${strong ? 'text-base font-semibold text-ink' : 'text-ink-muted'}`}>
    <dt>{label}</dt>
    <dd className="tabular-nums">{value}</dd>
  </div>
);

export const SaleDialog: React.FC<{ saleId: string; onClose: () => void }> = ({ saleId, onClose }) => {
  const { t } = useTranslation('reports');
  const canRefund = useAuthStore((s) => s.hasPermission('pos.refund'));
  const dual = useSettingsStore((s) => s.enableDualCurrencyDisplay);
  const names = useStaffNames();
  const [refunding, setRefunding] = useState(false);
  const [busy, setBusy] = useState<'print' | 'pdf' | null>(null);

  const { data, failed, retry } = useLoaded(async () => {
    const stored = await db.sales.get(saleId);
    if (!stored) return null;
    const [sale] = await withItems([stored]);
    const returns = (await db.returns.where('original_sale_id').equals(saleId).toArray())
      .filter((r) => r.status === 'completed')
      .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
    const returnItems = await db.return_items.where('return_id').anyOf(returns.map((r) => r.id)).toArray();
    return {
      sale,
      returns,
      returnItems,
      customer: sale.customer_id ? await db.customers.get(sale.customer_id) : undefined,
      refundable: await ReturnService.getRefundable(saleId),
    };
  }, [saleId]);

  // The dialog opens before the sale has loaded, so the button is focused once it exists
  const refundButton = useRef<HTMLButtonElement>(null);
  const loaded = Boolean(data);
  useEffect(() => { refundButton.current?.focus(); }, [loaded, refunding]);

  const send = async (kind: 'print' | 'pdf', run: () => Promise<PrintResult>) => {
    setBusy(kind);
    try {
      const result = await run();
      if (result.ok) toast.success(t(kind === 'print' ? 'sale.printed' : 'sale.saved'));
      else if (!result.cancelled) toast.error(result.message);
    } catch (error) {
      console.error('Receipt could not be printed:', error);
      toast.error(t('sale.printFailed'));
    } finally {
      setBusy(null);
    }
  };

  if (!data) {
    return (
      <Modal open onClose={onClose} title={t('sale.title', { number: '' })} size="lg">
        {failed ? <LoadError onRetry={retry} /> : data === null ? <EmptyState title={t('sale.missing')} /> : <SkeletonRows />}
      </Modal>
    );
  }

  const { sale, returns, returnItems, customer, refundable } = data;
  if (refunding && canRefund) {
    return <RefundDialog sale={sale} customer={customer} refundable={refundable} returns={returns} onClose={() => setRefunding(false)} />;
  }

  const state = saleState(sale);
  const discounts = sumMoney(sale.items.map((i) => i.discount ?? 0));
  const refunded = sale.refunded_amount ?? 0;
  const open = state !== 'void' && refundable.some((l) => l.quantityLeft > 0);
  const seller = names.get(sale.user_id ?? '');

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('sale.title', { number: saleNumber(sale) })}
      description={[formatDateTime(sale.created_at), seller && t('sale.soldBy', { name: seller }), customer && t('sale.soldTo', { name: customer.name })].filter(Boolean).join(', ')}
      footer={
        <>
          <Button icon={Printer} loading={busy === 'print'} disabled={busy !== null} onClick={() => send('print', () => printReceipt(sale.id, { copy: true }))}>{t('sale.print')}</Button>
          <Button icon={FileDown} loading={busy === 'pdf'} disabled={busy !== null} onClick={() => send('pdf', () => saveReceiptPdf(sale.id))}>{t('sale.savePdf')}</Button>
          {canRefund && open && <Button ref={refundButton} data-autofocus variant="primary" icon={Undo2} onClick={() => setRefunding(true)}>{t('sale.refund')}</Button>}
        </>
      }
    >
      <div className="space-y-5 text-sm">
        {state !== 'completed' && <Badge tone={STATE_TONE[state]}>{t(`state.${state}`)}</Badge>}

        <table className="w-full">
          <caption className="sr-only">{t('sale.lines')}</caption>
          <thead>
            <tr className="border-b border-line text-ink-muted">
              <th scope="col" className="pb-2 text-left font-medium">{t('sale.product')}</th>
              <th scope="col" className="pb-2 pl-3 text-right font-medium">{t('sale.quantity')}</th>
              <th scope="col" className="pb-2 pl-3 text-right font-medium">{t('sale.price')}</th>
              <th scope="col" className="pb-2 pl-3 text-right font-medium">{t('sale.discount')}</th>
              <th scope="col" className="pb-2 pl-3 text-right font-medium">{t('sale.lineTotal')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {sale.items.map((item) => (
              <tr key={item.id}>
                <td className="py-2">{item.product_name_snapshot}</td>
                <td className="py-2 pl-3 text-right">{formatNumber(item.quantity, 3)}</td>
                <td className="whitespace-nowrap py-2 pl-3 text-right">{money(item.price_snapshot)}</td>
                <td className="whitespace-nowrap py-2 pl-3 text-right">{item.discount ? `-${money(item.discount)}` : <span className="text-ink-faint">–</span>}</td>
                <td className="whitespace-nowrap py-2 pl-3 text-right">{money(lineTotal(item))}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="grid gap-5 border-t border-line pt-4 sm:grid-cols-2">
          <section>
            <h3 className="mb-2 font-semibold text-ink">{t('sale.payments')}</h3>
            <dl className="space-y-1">
              {salePayments(sale).map((p, i) => (
                <Line key={i} label={p.reference ? `${t(`method.${p.method}`)} ${p.reference}` : t(`method.${p.method}`)} value={money(p.amount)} />
              ))}
              {sale.cash_tendered !== undefined && <Line label={t('sale.cashGiven')} value={money(sale.cash_tendered)} />}
              {sale.change_given !== undefined && <Line label={t('sale.change')} value={money(sale.change_given)} />}
            </dl>
          </section>
          <dl className="space-y-1">
            {discounts > 0 && <Line label={t('sale.beforeDiscounts')} value={money(roundMoney(sale.total_amount + discounts))} />}
            {discounts > 0 && <Line label={t('sale.discounts')} value={`-${money(discounts)}`} />}
            <Line strong label={t('sale.total')} value={money(sale.total_amount)} />
            {dual && <Line label={t('sale.inLev')} value={formatMoney(roundMoney(eurToBgn(sale.total_amount)), 'BGN')} />}
            {sale.tax_amount !== undefined && (
              <Line
                label={sale.tax_rate === undefined ? t('sale.vat') : t('sale.vatRate', { rate: formatNumber(sale.tax_rate, 1) })}
                value={money(sale.tax_amount)}
              />
            )}
            {refunded > 0 && <Line label={t('sale.refundedTotal')} value={`-${money(refunded)}`} />}
            {refunded > 0 && <Line strong label={t('sale.kept')} value={money(roundMoney(sale.total_amount - refunded))} />}
          </dl>
        </div>

        {returns.length > 0 && (
          <section className="border-t border-line pt-4">
            <h3 className="mb-2 font-semibold text-ink">{t('sale.refunds')}</h3>
            <ul className="divide-y divide-line">
              {returns.map((r) => (
                <li key={r.id} className="flex justify-between gap-4 py-2">
                  <div className="min-w-0">
                    <p className="text-ink">
                      {returnItems.filter((i) => i.return_id === r.id).map((i) => `${i.product_name} × ${formatNumber(i.quantity_returned, 3)}`).join(', ')}
                    </p>
                    <p className="text-ink-faint">
                      {[r.return_number, formatDateTime(r.created_at), t(`reason.${r.reason}`), r.refund_method !== 'original_method' && t(`method.${r.refund_method}`), names.get(r.user_id), r.notes].filter(Boolean).join(', ')}
                    </p>
                  </div>
                  <span className="whitespace-nowrap tabular-nums text-ink">{money(r.total_refund)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {returns.length === 0 && state === 'completed' && <p className="text-ink-faint">{t('sale.noRefunds')}</p>}
      </div>
    </Modal>
  );
};
