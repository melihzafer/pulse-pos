import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Receipt } from 'lucide-react';
import { FIXED_RATE_EUR_TO_BGN, logActivity, useSettingsStore, type WorkspaceSettings } from '@pulse/core-logic';
import { Button, Field, Input, Panel, SkeletonRows, Switch, Textarea } from '../../../components/ui';
import { formatNumber, parseAmount } from '../../../lib/format';
import type { ScreenProps } from '../../../lib/navigation';
import { FormPanel, logSetting, useSavedNote } from '../parts';
import { saveShop } from '../shopData';
import { useShopRow } from './BusinessSection';

export const ReceiptsTaxSection: React.FC<{ onNavigate?: ScreenProps['onNavigate'] }> = ({ onNavigate }) => {
  const { t } = useTranslation('settings');
  const row = useShopRow();
  const dual = useSettingsStore((s) => s.enableDualCurrencyDisplay);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const [note, flash] = useSavedNote();

  return (
    <>
      {row === undefined
        ? <Panel title={t('receipts.title')}><SkeletonRows rows={4} /></Panel>
        : <ReceiptsForm row={row} />}
      <Panel title={t('receipts.displayTitle')} actions={note}>
        <Switch
          label={t('receipts.dual')}
          hint={t('receipts.dualHint', { rate: formatNumber(FIXED_RATE_EUR_TO_BGN, 5) })}
          checked={dual}
          onChange={(value) => {
            updateSettings({ enableDualCurrencyDisplay: value });
            logSetting(`Dual currency display ${value ? 'on' : 'off'}`);
            flash();
          }}
        />
        {onNavigate && (
          <div className="mt-3 border-t border-line pt-4">
            <Button icon={Receipt} onClick={() => onNavigate('receipt-designer')}>{t('receipts.designer')}</Button>
          </div>
        )}
      </Panel>
    </>
  );
};

const ReceiptsForm: React.FC<{ row: Partial<WorkspaceSettings> | null }> = ({ row }) => {
  const { t } = useTranslation('settings');
  const { workspaceId, taxRate } = useSettingsStore();
  const rate = row?.default_tax_rate ?? taxRate;
  const [form, setForm] = useState({
    rate: String(rate),
    header: row?.receipt_header ?? '',
    footer: row?.receipt_footer ?? '',
  });
  const [error, setError] = useState('');
  const typed = parseAmount(form.rate);
  const dirty = typed !== rate || form.header.trim() !== (row?.receipt_header ?? '') || form.footer.trim() !== (row?.receipt_footer ?? '');

  const save = async () => {
    if (!(typed >= 0 && typed <= 100)) {
      setError(t('receipts.rateInvalid'));
      return false;
    }
    setError('');
    const header = form.header.trim();
    const footer = form.footer.trim();
    await saveShop(workspaceId, { default_tax_rate: typed, receipt_header: header || undefined, receipt_footer: footer || undefined });
    setForm({ rate: String(typed), header, footer });
    await logActivity('settings_change', 'settings', typed === rate ? 'Changed receipt texts' : `Changed VAT rate from ${rate}% to ${typed}%`);
    return true;
  };

  return (
    <FormPanel title={t('receipts.title')} description={t('receipts.description')} dirty={dirty} onSave={save}>
      <Field label={t('receipts.rate')} hint={t('receipts.rateHint')} error={error} required className="max-w-xs">
        <Input inputMode="decimal" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} />
      </Field>
      <Field label={t('receipts.header')} hint={t('receipts.headerHint')}>
        <Textarea rows={2} value={form.header} onChange={(e) => setForm({ ...form, header: e.target.value })} />
      </Field>
      <Field label={t('receipts.footer')} hint={t('receipts.footerHint')}>
        <Textarea rows={2} value={form.footer} onChange={(e) => setForm({ ...form, footer: e.target.value })} />
      </Field>
    </FormPanel>
  );
};
