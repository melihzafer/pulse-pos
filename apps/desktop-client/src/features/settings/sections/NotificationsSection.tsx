import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isSupabaseConfigured, useSettingsStore } from '@pulse/core-logic';
import { Field, Input, Panel, Switch } from '../../../components/ui';
import { amountText, parseAmount } from '../../../lib/format';
import { FormPanel, logSetting, useSavedNote } from '../parts';

type Toggle = 'soundEnabled' | 'lowStock' | 'highValueSale' | 'failedSync';

export const NotificationsSection: React.FC = () => {
  const { t } = useTranslation('settings');
  const notifications = useSettingsStore((s) => s.notifications);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const [note, flash] = useSavedNote();
  // Without a server there is no sync that could fail
  const toggles: Toggle[] = ['soundEnabled', 'lowStock', 'highValueSale', ...(isSupabaseConfigured ? ['failedSync' as const] : [])];

  return (
    <>
      <Panel title={t('notifications.title')} description={t('notifications.description')} actions={note}>
        <div className="divide-y divide-line [&>*]:!rounded-none [&>*]:py-3 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
          {toggles.map((key) => (
            <Switch
              key={key}
              label={t(`notifications.${key}`)}
              hint={t(`notifications.${key}Hint`)}
              checked={notifications[key]}
              onChange={(value) => {
                updateSettings({ notifications: { ...notifications, [key]: value } });
                logSetting(`Notification ${key}: ${value ? 'on' : 'off'}`);
                flash();
              }}
            />
          ))}
        </div>
      </Panel>
      {(notifications.lowStock || notifications.highValueSale) && <Limits />}
    </>
  );
};

const Limits: React.FC = () => {
  const { t } = useTranslation('settings');
  const notifications = useSettingsStore((s) => s.notifications);
  const [stock, setStock] = useState(String(notifications.lowStockThreshold));
  const [amount, setAmount] = useState(amountText(notifications.highValueThreshold));
  const [errors, setErrors] = useState<{ stock?: string; amount?: string }>({});
  const dirty = stock.trim() !== String(notifications.lowStockThreshold) || parseAmount(amount) !== notifications.highValueThreshold;

  const save = () => {
    const units = Number(stock);
    const value = parseAmount(amount);
    const next = {
      stock: notifications.lowStock && !(stock.trim() !== '' && Number.isInteger(units) && units >= 0) ? t('notifications.stockInvalid') : undefined,
      amount: notifications.highValueSale && !(value > 0) ? t('notifications.amountInvalid') : undefined,
    };
    setErrors(next);
    if (next.stock || next.amount) return false;
    const limits = {
      lowStockThreshold: notifications.lowStock ? units : notifications.lowStockThreshold,
      highValueThreshold: notifications.highValueSale ? value : notifications.highValueThreshold,
    };
    useSettingsStore.getState().updateSettings({ notifications: { ...notifications, ...limits } });
    setStock(String(limits.lowStockThreshold));
    setAmount(amountText(limits.highValueThreshold));
    logSetting(`Notification limits: low stock ${limits.lowStockThreshold}, large sale ${limits.highValueThreshold}`);
    return true;
  };

  return (
    <FormPanel title={t('notifications.limits')} dirty={dirty} onSave={save}>
      <div className="grid grid-cols-2 gap-4">
        {notifications.lowStock && (
          <Field label={t('notifications.stockLimit')} hint={t('notifications.stockLimitHint')} error={errors.stock}>
            <Input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} />
          </Field>
        )}
        {notifications.highValueSale && (
          <Field label={t('notifications.amountLimit')} hint={t('notifications.amountLimitHint')} error={errors.amount}>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        )}
      </div>
    </FormPanel>
  );
};
