import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Minus, Plus } from 'lucide-react';
import {
  logActivity, ReturnService, roundMoney, salePayments, sumMoney, usePerson,
  type Customer, type LocalSale, type RefundableLine, type RefundMethod, type Return, type ReturnReason,
} from '@pulse/core-logic';
import { Button, Field, IconButton, Input, Modal, Segmented, Select } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { formatNumber, money } from '../../lib/format';
import { saleNumber } from '../reports/data';

const REASONS: ReturnReason[] = ['changed_mind', 'defective', 'wrong_item', 'not_as_described', 'damaged_in_transit', 'duplicate_order', 'other'];
const ERRORS = ['SALE_NOT_FOUND', 'NOTHING_TO_REFUND', 'TOO_MANY', 'CUSTOMER_REQUIRED', 'NO_GIFT_CARD', 'MORE_THAN_CARD_PAID', 'NO_DEBT_ACCOUNT', 'DEBT_TOO_LOW', 'GIFT_CARD_USED', 'GIFT_ALREADY_GIVEN'];

interface Props {
  sale: LocalSale;
  customer?: Customer;
  refundable: RefundableLine[];
  /** Completed refunds of this sale so far */
  returns: Return[];
  onClose: () => void;
}

export const RefundDialog: React.FC<Props> = ({ sale, customer, refundable, returns, onClose }) => {
  const { t } = useTranslation('reports');
  const person = usePerson();
  const canRefund = usePermission('pos.refund');
  const paid = salePayments(sale);
  const methods: RefundMethod[] = ['cash', 'card'];
  // Refunds are loaded onto the first card of the sale, so it may get back only what it paid itself
  const cardNumber = paid.find((p) => p.method === 'gift_card')?.reference;
  const cardPaid = sumMoney(paid.filter((p) => p.method === 'gift_card' && p.reference === cardNumber).map((p) => p.amount));
  const cardRefunded = sumMoney(returns.filter((r) => r.refund_method === 'gift_card').map((r) => r.total_refund));
  const cardLeft = Math.max(0, roundMoney(cardPaid - cardRefunded));
  if (cardLeft > 0) methods.push('gift_card');
  if (paid.some((p) => p.method === 'on_account')) methods.push('on_account');
  if (customer) methods.push('store_credit');
  // Suggest the way most of it was paid
  const largest = [...paid].sort((a, b) => b.amount - a.amount)[0]?.method;
  const [method, setMethod] = useState<RefundMethod>(methods.find((m) => m === largest) ?? 'cash');
  // Kept as typed text, so that "0." can be finished into 0.5 for weighed goods
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [shelf, setShelf] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState<ReturnReason | ''>('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  if (!canRefund) return null;

  const lines = refundable.filter((l) => l.quantityLeft > 0);
  const quantityOf = (line: RefundableLine) => Math.min(Number((typed[line.item.id] ?? '').replace(',', '.')) || 0, line.quantityLeft);
  const chosen = lines.filter((l) => quantityOf(l) > 0);
  const total = sumMoney(chosen.map((l) => ReturnService.refundAmount(l, quantityOf(l))));
  const set = (line: RefundableLine, text: string) => {
    setError('');
    const tooMany = Number(text.replace(',', '.')) > line.quantityLeft;
    setTyped((q) => ({ ...q, [line.item.id]: tooMany ? String(line.quantityLeft) : text }));
  };
  const tooMuchForCard = method === 'gift_card' && total > cardLeft;

  const submit = async () => {
    if (!canRefund || saving || chosen.length === 0 || tooMuchForCard || !person) return;
    if (!reason) {
      setReasonMissing(true);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const record = await ReturnService.refundSale({
        saleId: sale.id,
        lines: chosen.map((l) => ({ saleItemId: l.item.id, quantity: quantityOf(l), restock: shelf[l.item.id] ?? true })),
        method,
        reason,
        notes: notes.trim() || undefined,
        userId: person.id,
      });
      await logActivity('refund', 'sale', `Refunded ${money(record.total_refund)} from receipt ${saleNumber(sale)} (${method}), ${record.return_number}`, sale.id);
      toast.success(t('refund.done', { amount: money(record.total_refund), number: saleNumber(sale) }));
      onClose();
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : '';
      if (!ERRORS.includes(code)) console.error('Refund failed:', failure);
      setError(t(`refund.error.${ERRORS.includes(code) ? code : 'UNKNOWN'}`));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="lg"
      title={t('refund.title', { number: saleNumber(sale) })}
      onClose={onClose}
      onSubmit={submit}
      dismissible={!saving}
      footer={
        <>
          {/* In the footer, so the amount to hand over never scrolls out of sight */}
          <div className="mr-auto min-w-0" aria-live="polite">
            <p className="text-sm text-ink-muted">{t(`refund.give.${method}`)}</p>
            <p className="text-3xl font-semibold tabular-nums text-ink">{money(total)}</p>
          </div>
          <Button onClick={onClose} disabled={saving}>{t('refund.back')}</Button>
          <Button type="submit" variant="primary" size="lg" loading={saving} disabled={chosen.length === 0 || tooMuchForCard}>
            {chosen.length === 0 ? t('refund.choose') : t('refund.confirm', { amount: money(total) })}
          </Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <div>
          <div className="mb-2 flex items-center justify-between gap-4">
            <p className="font-semibold text-ink">{t('refund.what')}</p>
            <Button size="sm" data-autofocus onClick={() => setTyped(Object.fromEntries(lines.map((l) => [l.item.id, String(l.quantityLeft)])))}>{t('refund.everything')}</Button>
          </div>
          <ul className="divide-y divide-line border-y border-line">
            {lines.map((line) => {
              const { id, product_name_snapshot: name, gift_card_number: card } = line.item;
              const quantity = quantityOf(line);
              // Only goods sold by weight can come back in parts of a unit
              const weighed = !Number.isInteger(line.item.quantity);
              const typable = weighed ? /^\d*([.,]\d{0,3})?$/ : /^\d*$/;
              return (
                <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
                  <div className="min-w-40 flex-1">
                    <p className="font-medium text-ink">{name}</p>
                    <p className="text-ink-faint">{t('refund.left', { count: line.quantityLeft, quantity: formatNumber(line.quantityLeft, 3), amount: money(line.amountLeft) })}</p>
                  </div>
                  <label className="flex w-36 items-center gap-2 text-ink-muted">
                    {!card && (
                      <>
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-accent"
                          checked={shelf[id] ?? true}
                          disabled={quantity === 0}
                          onChange={(e) => setShelf((s) => ({ ...s, [id]: e.target.checked }))}
                        />
                        <span className={quantity === 0 ? 'text-ink-faint' : undefined}>{t('refund.restock')}</span>
                      </>
                    )}
                  </label>
                  <div className="flex items-center gap-1">
                    <IconButton icon={Minus} label={t('refund.less', { name })} disabled={quantity <= 0} onClick={() => set(line, String(Math.max(0, Math.round((quantity - 1) * 1000) / 1000)))} />
                    <Input
                      className="!w-16 text-center"
                      inputMode={weighed ? 'decimal' : 'numeric'}
                      aria-label={t('refund.quantityOf', { name })}
                      value={typed[id] ?? '0'}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => { if (typable.test(e.target.value)) set(line, e.target.value); }}
                      onBlur={() => set(line, String(quantity))}
                    />
                    <IconButton icon={Plus} label={t('refund.more', { name })} disabled={quantity >= line.quantityLeft} onClick={() => set(line, String(Math.round((quantity + 1) * 1000) / 1000))} />
                  </div>
                  <span className="w-24 text-right tabular-nums text-ink">{quantity > 0 ? money(ReturnService.refundAmount(line, quantity)) : '–'}</span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('refund.reason')} required error={reasonMissing && !reason ? t('refund.reasonMissing') : undefined}>
            <Select value={reason} onChange={(e) => setReason(e.target.value as ReturnReason | '')}>
              <option value="">{t('refund.reasonPick')}</option>
              {REASONS.map((r) => <option key={r} value={r}>{t(`reason.${r}`)}</option>)}
            </Select>
          </Field>
          <Field label={t('refund.note')}>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
          </Field>
        </div>

        <div>
          <p className="mb-1.5 font-medium text-ink">{t('refund.method')}</p>
          <Segmented size="lg" label={t('refund.method')} value={method} onChange={(m) => { setError(''); setMethod(m); }} options={methods.map((m) => ({ value: m, label: t(`method.${m}`) }))} />
          {largest === 'food_voucher' && <p className="mt-1.5 text-warn">{t('refund.voucherPaid')}</p>}
          {tooMuchForCard && <p className="mt-1.5 text-bad" role="alert">{t('refund.cardLimit', { amount: money(cardLeft) })}</p>}
        </div>

        {error && <p className="text-bad" role="alert">{error}</p>}
      </div>
    </Modal>
  );
};
