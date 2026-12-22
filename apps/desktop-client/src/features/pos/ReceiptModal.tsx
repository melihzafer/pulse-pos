import React, { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { FileDown, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { db, eurToBgn, formatMoney, salePayments, sumMoney, roundMoney, useSettingsStore } from '@pulse/core-logic';
import { Button, EmptyState, Modal, SkeletonRows } from '../../components/ui';
import { formatDateTime, formatNumber, formatPercent, money } from '../../lib/format';
import { printReceipt, saveReceiptPdf, type PrintResult } from '../../lib/print';

interface ReceiptModalProps {
  /** null keeps the dialog closed */
  saleId: string | null;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ saleId, onClose }) =>
  // Keyed, so nothing of the previous sale can show for a moment
  saleId ? <ReceiptDialog key={saleId} saleId={saleId} onClose={onClose} /> : null;

async function loadReceipt(saleId: string) {
  const sale = await db.sales.get(saleId);
  if (!sale) return null;
  const items = sale.items?.length ? sale.items : await db.sale_items.where('sale_id').equals(saleId).toArray();
  const customer = sale.customer_id ? await db.customers.get(sale.customer_id) : undefined;
  const cards = new Map<string, number>();
  for (const { method, reference } of salePayments(sale)) {
    if (method !== 'gift_card' || !reference) continue;
    const card = await db.gift_cards.where('card_number').equals(reference).first();
    if (card) cards.set(reference, card.balance);
  }
  return { sale, items, customer, cards };
}

const ReceiptDialog: React.FC<{ saleId: string; onClose: () => void }> = ({ saleId, onClose }) => {
  const { t } = useTranslation('payment');
  const autoPrint = useSettingsStore((s) => s.printer.autoPrint);
  const dual = useSettingsStore((s) => s.enableDualCurrencyDisplay);
  const [busy, setBusy] = useState<'print' | 'pdf' | null>(null);
  const autoPrinted = useRef(false);
  const data = useLiveQuery(() => loadReceipt(saleId).catch((error) => {
    console.error('Receipt could not be loaded:', error);
    return null;
  }), [saleId]);

  const sale = data?.sale;
  const number = sale?.receipt_number ?? saleId.slice(0, 8);

  const run = async (kind: 'print' | 'pdf', action: (id: string) => Promise<PrintResult>) => {
    setBusy(kind);
    const failed = kind === 'print' ? t('receipt.printFailed') : t('receipt.saveFailed');
    try {
      const result = await action(saleId);
      if (result.ok) toast.success(t(kind === 'print' ? 'receipt.printed' : 'receipt.saved', { number }));
      else if (!result.cancelled) toast.error(failed, { description: result.message });
    } catch (error) {
      console.error('Receipt output failed:', error);
      toast.error(failed);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (!autoPrint || !sale || autoPrinted.current) return;
    autoPrinted.current = true;
    void run('print', printReceipt);
  }, [autoPrint, sale]);

  const items = data?.items ?? [];
  const discounts = sumMoney(items.map((item) => item.discount ?? 0));
  const change = sale?.change_given ?? 0;
  const headline = change > 0 ? change : sale?.total_amount ?? 0;

  return (
    <Modal
      open
      size="md"
      title={t('receipt.title')}
      description={sale ? t('receipt.number', { number, date: formatDateTime(sale.created_at) }) : undefined}
      onClose={onClose}
      footer={
        <>
          <Button size="lg" icon={FileDown} disabled={!sale || busy !== null} loading={busy === 'pdf'} onClick={() => void run('pdf', saveReceiptPdf)}>
            {t('receipt.pdf')}
          </Button>
          <Button size="lg" icon={Printer} disabled={!sale || busy !== null} loading={busy === 'print'} onClick={() => void run('print', printReceipt)}>
            {t('receipt.print')}
          </Button>
          <Button size="lg" variant="primary" data-autofocus onClick={onClose} className="ml-auto min-w-[11rem]" data-testid="receipt-new-sale">
            {t('receipt.newSale')}
            <kbd className="rounded border border-white/40 px-1.5 font-sans text-xs font-medium">Enter</kbd>
          </Button>
        </>
      }
    >
      {data === undefined ? (
        <SkeletonRows rows={4} />
      ) : !sale ? (
        <EmptyState title={t('receipt.notFound')} />
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg bg-surface-sunken px-4 py-3 text-center">
            <p className="text-sm font-medium text-ink-muted">{change > 0 ? t('receipt.change') : t('receipt.paid')}</p>
            <p className="text-6xl font-semibold leading-tight tabular-nums text-ink" data-testid="receipt-headline">{money(headline)}</p>
            <p className="flex min-h-5 justify-center gap-x-4 text-sm tabular-nums text-ink-muted">
              {dual && <span>{formatMoney(eurToBgn(headline), 'BGN')}</span>}
              {change > 0 && sale.cash_tendered !== undefined && <span>{t('receipt.handed', { amount: money(sale.cash_tendered) })}</span>}
            </p>
          </div>

          {data.customer && <p className="text-sm text-ink-muted">{t('receipt.customer', { name: data.customer.name })}</p>}

          <ul aria-label={t('receipt.items')} tabIndex={0} className="max-h-[min(12rem,22vh)] divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
            {items.map((item) => (
              <li key={item.id} className="flex items-baseline gap-3 px-3 py-1.5">
                <span className="w-8 shrink-0 text-right tabular-nums text-ink-muted">{formatNumber(item.quantity, 3)}</span>
                <span className="min-w-0 flex-1 break-words">
                  {item.product_name_snapshot}
                  {(item.discount ?? 0) > 0 && <span className="block text-ink-muted">{t('receipt.discount', { amount: money(item.discount) })}</span>}
                </span>
                <span className="shrink-0 tabular-nums">{money(roundMoney(item.price_snapshot * item.quantity - (item.discount ?? 0)))}</span>
              </li>
            ))}
          </ul>

          <dl className="space-y-1 text-sm">
            {discounts > 0 && (
              <>
                <Row label={t('receipt.beforeDiscounts')} value={money(sumMoney([sale.total_amount, discounts]))} />
                <Row label={t('receipt.discounts')} value={money(-discounts)} />
              </>
            )}
            <div className="flex justify-between gap-4 text-lg font-semibold">
              <dt>{t('receipt.total')}</dt>
              <dd className="tabular-nums">{money(sale.total_amount)}</dd>
            </div>
            {sale.tax_amount !== undefined && sale.tax_amount > 0 && (
              <Row
                label={sale.tax_rate !== undefined ? t('receipt.vat', { rate: formatPercent(sale.tax_rate) }) : t('receipt.vatMixed')}
                value={money(sale.tax_amount)}
              />
            )}
            <div className="space-y-1 border-t border-line pt-1">
              {salePayments(sale).filter((payment) => payment.amount !== 0).map((payment, index) => {
                const left = payment.reference ? data.cards.get(payment.reference) : undefined;
                return (
                  <Row
                    key={index}
                    label={
                      <>
                        {t(`method.${payment.method}`)}
                        {payment.reference && <span className="ml-2 font-mono text-xs">{payment.reference}</span>}
                        {left !== undefined && <span className="block">{t('receipt.giftLeft', { amount: money(left) })}</span>}
                      </>
                    }
                    value={money(payment.amount)}
                  />
                );
              })}
            </div>
          </dl>
        </div>
      )}
    </Modal>
  );
};

const Row: React.FC<{ label: React.ReactNode; value: string }> = ({ label, value }) => (
  <div className="flex justify-between gap-4 text-ink-muted">
    <dt className="min-w-0">{label}</dt>
    <dd className="shrink-0 tabular-nums">{value}</dd>
  </div>
);
