import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, logActivity, useSettingsStore, type WorkspaceSettings } from '@pulse/core-logic';
import { Field, Input, Panel, SkeletonRows, Textarea } from '../../../components/ui';
import { FormPanel } from '../parts';
import { saveShop } from '../shopData';

/** null: there is no row yet. undefined: still reading. */
export const useShopRow = () => {
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  return useLiveQuery(async () => (await db.workspace_settings.where('workspace_id').equals(workspaceId).first()) ?? null, [workspaceId]);
};

export const BusinessSection: React.FC = () => {
  const { t } = useTranslation('settings');
  const row = useShopRow();
  if (row === undefined) return <Panel title={t('business.title')}><SkeletonRows rows={4} /></Panel>;
  return <BusinessForm row={row} />;
};

const BusinessForm: React.FC<{ row: Partial<WorkspaceSettings> | null }> = ({ row }) => {
  const { t } = useTranslation('settings');
  const { workspaceId, workspaceName } = useSettingsStore();
  const stored = {
    business_name: row?.business_name ?? workspaceName,
    address: row?.address ?? '',
    phone: row?.phone ?? '',
    vat_number: row?.vat_number ?? '',
  };
  const [form, setForm] = useState(stored);
  const [error, setError] = useState('');
  const keys = Object.keys(stored) as Array<keyof typeof stored>;
  const dirty = keys.some((k) => form[k].trim() !== stored[k]);
  const set = (key: keyof typeof stored) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = async () => {
    if (!form.business_name.trim()) {
      setError(t('business.nameRequired'));
      return false;
    }
    setError('');
    const clean = Object.fromEntries(keys.map((k) => [k, form[k].trim()])) as typeof stored;
    await saveShop(workspaceId, {
      business_name: clean.business_name,
      address: clean.address || undefined,
      phone: clean.phone || undefined,
      vat_number: clean.vat_number || undefined,
    });
    setForm(clean);
    await logActivity('settings_change', 'settings', `Changed business details: ${clean.business_name}`);
    return true;
  };

  return (
    <FormPanel title={t('business.title')} description={t('business.description')} dirty={dirty} onSave={save}>
      <Field label={t('business.name')} required error={error}>
        <Input value={form.business_name} onChange={set('business_name')} />
      </Field>
      <Field label={t('business.address')}>
        <Textarea rows={2} value={form.address} onChange={set('address')} />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label={t('business.phone')}>
          <Input type="tel" value={form.phone} onChange={set('phone')} />
        </Field>
        <Field label={t('business.vatNumber')}>
          <Input value={form.vat_number} onChange={set('vat_number')} />
        </Field>
      </div>
    </FormPanel>
  );
};
