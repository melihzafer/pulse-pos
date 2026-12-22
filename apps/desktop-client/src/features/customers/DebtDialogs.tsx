import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { DebtService, logActivity, signedInPerson, useSettingsStore, type CustomerDebtAccount, type LocalCustomer } from '@pulse/core-logic';
import { Button, Field, Input, Modal } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { amountText, money, parseAmount } from '../../lib/format';
import { CustomerPicker } from './CustomerPicker';

/** What the debt service refused, in words */
export const debtError = (error: unknown, t: (key: string) => string) => {
  const code = error instanceof Error ? error.message : '';
  const known = ['ACCOUNT_EXISTS', 'ACCOUNT_NOT_ACTIVE', 'PAYMENT_EXCEEDS_BALANCE', 'CREDIT_LIMIT_EXCEEDED', 'AMOUNT_MUST_BE_POSITIVE', 'BALANCE_NOT_ZERO'];
  return t(known.includes(code) ? `error.${code}` : 'error.save');
};

/** Empty means no limit, otherwise a number from 0 up */
const readLimit = (text: string) => (text.trim() === '' ? 0 : parseAmount(text));

interface OpenProps {
  /** Set when the customer is already known, such as from their profile */
  initial?: LocalCustomer;
  onClose: () => void;
  onOpened: (accountId: string) => void;
}

export const OpenAccountDialog: React.FC<OpenProps> = ({ initial, onClose, onOpened }) => {
  const { t } = useTranslation('customers');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canManage = usePermission('customers.credit');
  const [customer, setCustomer] = useState<LocalCustomer | null>(initial ?? null);
  const [limitText, setLimitText] = useState('');
  const [saving, setSaving] = useState(false);
  const limit = readLimit(limitText);

  const open = async () => {
    if (!canManage || !customer || Number.isNaN(limit)) return;
    setSaving(true);
    try {
      const account = await DebtService.createAccount({ workspaceId, customerId: customer.id, creditLimit: limit });
      await logActivity('create', 'debt', t('log.accountOpened', { name: customer.name }), account.id);
      toast.success(t('debt.opened', { name: customer.name }));
      onOpened(account.id);
    } catch (error) {
      console.error('Account was not opened:', error);
      toast.error(debtError(error, t));
      setSaving(false);
    }
  };

  const choose = async (picked: LocalCustomer) => {
    if (!canManage) return;
    const existing = await DebtService.getAccountByCustomer(picked.id, workspaceId);
    if (existing) onOpened(existing.id);
    else setCustomer(picked);
  };

  if (!canManage) return null;

  if (!customer) {
    return (
      <Modal open title={t('debt.open')} description={t('debt.pickCustomer')} onClose={onClose}>
        <CustomerPicker onPick={(picked) => void choose(picked)} />
      </Modal>
    );
  }

  return (
    <Modal
      key="limit"
      open
      size="sm"
      title={t('debt.open')}
      description={t('debt.openExplain', { name: customer.name })}
      onClose={onClose}
      onSubmit={open}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={() => (initial ? onClose() : setCustomer(null))} disabled={saving}>{t(initial ? 'cancel' : 'back')}</Button>
          <Button type="submit" variant="primary" loading={saving}>{t('debt.open')}</Button>
        </>
      }
    >
      <Field label={t('debt.limit')} hint={t('debt.limitHint')} error={Number.isNaN(limit) ? t('pay.invalid') : undefined}>
        <Input autoFocus data-autofocus inputMode="decimal" value={limitText} onChange={(e) => setLimitText(e.target.value)} />
      </Field>
    </Modal>
  );
};

interface AccountProps {
  account: CustomerDebtAccount;
  name: string;
  onClose: () => void;
}

export const ChargeDialog: React.FC<AccountProps> = ({ account, name, onClose }) => {
  const { t } = useTranslation('customers');
  const canManage = usePermission('customers.credit');
  const [amountText, setAmountText] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const amount = parseAmount(amountText);
  const room = account.credit_limit > 0 ? Math.max(0, account.credit_limit - account.current_balance) : Infinity;
  const over = amount > room + 0.001;

  const save = async () => {
    if (!canManage) return;
    setTried(true);
    const userId = signedInPerson()?.id;
    if (!userId || !(amount >= 0.01) || over || !note.trim()) return;
    setSaving(true);
    try {
      await DebtService.addCharge({ accountId: account.id, amount, notes: note.trim(), userId });
      await logActivity('update', 'debt', t('log.charge', { amount: money(amount), name, note: note.trim() }), account.id);
      toast.success(t('debt.charged', { amount: money(amount), name }));
      onClose();
    } catch (error) {
      console.error('Charge was not saved:', error);
      toast.error(debtError(error, t));
      setSaving(false);
    }
  };

  if (!canManage) return null;

  return (
    <Modal
      open
      size="sm"
      title={t('debt.addCharge')}
      description={t('debt.chargeExplain', { name })}
      onClose={onClose}
      onSubmit={save}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving}>{t('debt.addCharge')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label={t('pay.amount')}
          required
          error={over ? t('debt.overLimit', { amount: money(room) }) : tried && !(amount >= 0.01) ? t('pay.invalid') : undefined}
          hint={Number.isFinite(room) ? t('debt.room', { amount: money(room) }) : undefined}
        >
          <Input inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
        </Field>
        <Field label={t('debt.chargeNote')} required error={tried && !note.trim() ? t('debt.chargeNoteMissing') : undefined}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
        </Field>
      </div>
    </Modal>
  );
};

export const LimitDialog: React.FC<AccountProps> = ({ account, name, onClose }) => {
  const { t } = useTranslation('customers');
  const canManage = usePermission('customers.credit');
  const [text, setText] = useState(account.credit_limit > 0 ? amountText(account.credit_limit) : '');
  const [saving, setSaving] = useState(false);
  const limit = readLimit(text);

  const save = async () => {
    if (!canManage || Number.isNaN(limit)) return;
    setSaving(true);
    try {
      await DebtService.updateCreditLimit(account.id, limit);
      await logActivity('update', 'debt', t(limit > 0 ? 'log.limit' : 'log.noLimit', { amount: money(limit), name }), account.id);
      toast.success(t('form.saved', { name }));
      onClose();
    } catch (error) {
      console.error('Limit was not saved:', error);
      toast.error(t('error.save'));
      setSaving(false);
    }
  };

  if (!canManage) return null;

  return (
    <Modal
      open
      size="sm"
      title={t('debt.changeLimit')}
      description={name}
      onClose={onClose}
      onSubmit={save}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving}>{t('form.save')}</Button>
        </>
      }
    >
      <Field label={t('debt.limit')} hint={t('debt.limitHint')} error={Number.isNaN(limit) ? t('pay.invalid') : undefined}>
        <Input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} />
      </Field>
    </Modal>
  );
};
