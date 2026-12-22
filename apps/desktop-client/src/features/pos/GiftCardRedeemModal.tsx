import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GiftCardService, roundMoney, type GiftCard } from '@pulse/core-logic';
import { Button, Field, Input, Modal } from '../../components/ui';
import { money, parseAmount } from '../../lib/format';
import { decimalSeparator } from './amountEntry';
import { useScanClaim } from './scanClaim';

interface GiftCardRedeemModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The most this payment can take */
  maxAmount: number;
  /** A number already scanned in the payment dialog */
  initialNumber?: string;
  usedNumbers?: string[];
  /** Only notes the payment. The card is charged when the sale is stored. */
  onRedeem: (cardNumber: string, amount: number) => void;
}

export const GiftCardRedeemModal: React.FC<GiftCardRedeemModalProps> = (props) =>
  props.isOpen ? <RedeemDialog {...props} /> : null;

const RedeemDialog: React.FC<GiftCardRedeemModalProps> = ({ onClose, maxAmount, initialNumber = '', usedNumbers = [], onRedeem }) => {
  const { t } = useTranslation('payment');
  const [number, setNumber] = useState(initialNumber);
  const [card, setCard] = useState<GiftCard | null>(null);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string>();
  const [checking, setChecking] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const limit = card ? Math.min(card.balance, maxAmount) : 0;

  const lookUp = async (value: string) => {
    const wanted = GiftCardService.normalizeCardNumber(value);
    if (!wanted) return;
    setChecking(true);
    setError(undefined);
    try {
      const found = await GiftCardService.getGiftCard(wanted);
      const problem = !found
        ? 'gift.notFound'
        : usedNumbers.includes(found.card_number)
          ? 'gift.alreadyAdded'
          : found.balance <= 0
            ? 'gift.empty'
            : !found.is_active
              ? 'gift.inactive'
              : undefined;
      if (problem) setError(t(problem));
      setCard(problem ? null : found);
      if (found && !problem) setAmount(Math.min(found.balance, maxAmount).toFixed(2).replace('.', decimalSeparator()));
    } catch (failure) {
      console.error('Gift card lookup failed:', failure);
      setError(t('gift.lookupFailed'));
    } finally {
      setChecking(false);
    }
  };

  useScanClaim((code) => {
    setNumber(code);
    setCard(null);
    void lookUp(code);
  });

  useEffect(() => {
    if (initialNumber) void lookUp(initialNumber);
  }, []);
  useEffect(() => {
    if (card) amountRef.current?.select();
  }, [card]);

  const submit = () => {
    if (!card) return void lookUp(number);
    const value = parseAmount(amount);
    if (!(value > 0) || value > limit) return setError(t('gift.badAmount', { amount: money(limit) }));
    onRedeem(card.card_number, value);
    onClose();
  };

  return (
    <Modal
      open
      size="sm"
      title={t('gift.redeemTitle')}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel', { ns: 'translation' })}</Button>
          <Button type="submit" variant="primary" loading={checking}>{card ? t('gift.add') : t('gift.check')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('gift.number')} hint={card ? undefined : t('gift.numberHint')} error={card ? undefined : error}>
          <Input
            value={number}
            data-autofocus
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={(e) => {
              setNumber(e.target.value);
              setCard(null);
              setError(undefined);
            }}
          />
        </Field>

        {card && (
          <>
            <div className="rounded-lg bg-surface-sunken px-4 py-3">
              <p className="text-sm text-ink-muted">{t('gift.balance')}</p>
              <p className="text-3xl font-semibold tabular-nums text-ink">{money(card.balance)}</p>
            </div>
            <Field
              label={t('gift.amount')}
              hint={[
                t('gift.maxHint', { amount: money(limit) }),
                t('gift.after', { amount: money(roundMoney(card.balance - Math.min(limit, parseAmount(amount) || 0))) }),
              ].join('. ')}
              error={error}
            >
              <Input
                ref={amountRef}
                value={amount}
                inputMode="decimal"
                autoComplete="off"
                className="h-12 text-right text-xl font-semibold"
                onChange={(e) => {
                  setAmount(e.target.value);
                  setError(undefined);
                }}
              />
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
};
