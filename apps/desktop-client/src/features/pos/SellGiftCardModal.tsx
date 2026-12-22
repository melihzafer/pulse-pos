import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GiftCardService, useAuthStore, useCartStore } from '@pulse/core-logic';
import { toast } from 'sonner';
import { Button, Field, Input, Modal } from '../../components/ui';
import { money, parseAmount } from '../../lib/format';
import { useScanClaim } from './scanClaim';

interface SellGiftCardModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const PRESETS = [10, 20, 50, 100];
/** Also stops a barcode scanned into the value field */
const MAX_VALUE = 5000;

export const SellGiftCardModal: React.FC<SellGiftCardModalProps> = (props) =>
  props.isOpen ? <SellDialog {...props} /> : null;

/** Only puts the card into the cart. It is created when the sale is paid. */
const SellDialog: React.FC<SellGiftCardModalProps> = ({ onClose }) => {
  const { t } = useTranslation('payment');
  const canSell = useAuthStore((s) => s.hasPermission('pos.sell'));
  const [amount, setAmount] = useState('');
  const [number, setNumber] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; number?: string }>({});
  const [saving, setSaving] = useState(false);

  // A scanned card fills the number field, wherever the caret was
  useScanClaim((code) => {
    setNumber(code);
    setErrors({});
  });

  const submit = async () => {
    if (!canSell || saving) return;
    const value = parseAmount(amount);
    const typed = GiftCardService.normalizeCardNumber(number);
    const invalid: typeof errors = {};
    if (!(value >= 1 && value <= MAX_VALUE)) invalid.amount = t('sell.badAmount', { max: money(MAX_VALUE) });
    if (typed && !/^[A-Z0-9-]{6,32}$/.test(typed)) invalid.number = t('sell.badNumber');
    setErrors(invalid);
    if (invalid.amount || invalid.number) return;

    setSaving(true);
    try {
      const cardNumber = typed || GiftCardService.generateCardNumber();
      if (useCartStore.getState().items.some((i) => i.giftCard?.number === cardNumber)) {
        return setErrors({ number: t('sell.inCart') });
      }
      if (await GiftCardService.getGiftCard(cardNumber)) return setErrors({ number: t('sell.taken') });
      await useCartStore.getState().addGiftCard(cardNumber, value, t('sell.lineName', { number: cardNumber }));
      toast.success(t('sell.added', { number: cardNumber }));
      onClose();
    } catch (error) {
      console.error('Gift card was not added:', error);
      toast.error(t('sell.failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={t('sell.title')}
      description={t('sell.description')}
      onClose={onClose}
      onSubmit={() => void submit()}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('common.cancel', { ns: 'translation' })}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canSell}>{t('sell.add')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('sell.amount')} error={errors.amount} required>
          <Input
            value={amount}
            data-autofocus
            inputMode="decimal"
            autoComplete="off"
            className="h-12 text-right text-xl font-semibold"
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <div role="group" aria-label={t('sell.presets')} className="grid grid-cols-4 gap-2">
          {PRESETS.map((preset) => (
            <Button key={preset} size="lg" aria-pressed={amount === String(preset)} onClick={() => setAmount(String(preset))} className="!px-2 tabular-nums aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-ink">
              {money(preset)}
            </Button>
          ))}
        </div>
        <Field label={t('sell.number')} hint={t('sell.numberHint')} error={errors.number}>
          <Input value={number} autoComplete="off" spellCheck={false} className="font-mono" onChange={(e) => setNumber(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
};
