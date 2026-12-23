import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Banknote, CreditCard } from 'lucide-react';
import { roundMoney } from '@pulse/core-logic';
import { Button, Field, Input, Modal, Segmented } from '../../components/ui';
import { amountText, money, parseAmount } from '../../lib/format';

export type Tender = 'cash' | 'card';

export const TenderChoice: React.FC<{ value: Tender; onChange: (value: Tender) => void }> = ({ value, onChange }) => {
  const { t } = useTranslation('customers');
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-ink" aria-hidden>{t('pay.method')}</p>
      <Segmented
        size="lg"
        className="flex w-full"
        label={t('pay.method')}
        value={value}
        onChange={onChange}
        options={[{ value: 'cash', label: t('pay.cash'), icon: Banknote }, { value: 'card', label: t('pay.card'), icon: CreditCard }]}
      />
    </div>
  );
};

interface Props {
  title: string;
  description?: string;
  /** What is left to pay. More than this is refused. */
  due: number;
  onClose: () => void;
  /** Saves the payment. Throwing keeps the dialog open and shows `errorText`. */
  onPay: (amount: number, method: Tender, note: string) => Promise<void>;
  errorText: (error: unknown) => string;
}

/** Money towards a debt or a layaway. The whole amount is filled in, so Enter pays the rest. */
export const PaymentDialog: React.FC<Props> = ({ title, description, due, onClose, onPay, errorText }) => {
  const { t } = useTranslation('customers');
  const [text, setText] = useState(amountText(due));
  const [method, setMethod] = useState<Tender>('cash');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  /** A second Enter in the same tick still sees the old state */
  const busy = useRef(false);
  const amount = parseAmount(text);
  const problem = !(amount >= 0.01) ? t('pay.invalid') : amount > due ? t('pay.tooMuch', { amount: money(due) }) : '';

  const submit = async () => {
    if (problem || busy.current) return;
    busy.current = true;
    setSaving(true);
    setFailure('');
    try {
      await onPay(amount, method, note.trim());
    } catch (error) {
      console.error('Payment was not saved:', error);
      setFailure(errorText(error));
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={title}
      description={description}
      onClose={onClose}
      onSubmit={submit}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" size="lg" loading={saving} disabled={Boolean(problem)}>
            {problem ? t('pay.take') : t('pay.takeAmount', { amount: money(amount) })}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <dl className="flex items-baseline justify-between">
          <dt className="text-sm text-ink-muted">{t('pay.left')}</dt>
          <dd className="text-2xl font-semibold tabular-nums">{money(due)}</dd>
        </dl>
        <Field
          label={t('pay.amount')}
          error={problem || undefined}
          hint={!problem && amount < due ? t('pay.after', { amount: money(roundMoney(due - amount)) }) : t('pay.settles')}
        >
          <Input data-autofocus inputMode="decimal" className="!h-12 !text-xl text-right" value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} />
        </Field>
        <TenderChoice value={method} onChange={setMethod} />
        <Field label={t('pay.note')}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
        </Field>
        {failure && <p className="text-sm text-bad" role="alert">{failure}</p>}
      </div>
    </Modal>
  );
};
