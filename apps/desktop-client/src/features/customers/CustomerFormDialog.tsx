import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { logActivity, useSettingsStore, type Customer } from '@pulse/core-logic';
import { Button, Field, Input, Modal } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { createCustomer, liveCustomers, samePhone, updateCustomer } from './data';

interface Props {
  /** Leave out to add a new one */
  customer?: Customer;
  onClose: () => void;
  onSaved?: (customerId: string) => void;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const CustomerFormDialog: React.FC<Props> = ({ customer, onClose, onSaved }) => {
  const { t } = useTranslation('customers');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canEdit = usePermission('customers.edit');
  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer?.phone ?? '');
  const [email, setEmail] = useState(customer?.email ?? '');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const others = useLiveQuery(() => liveCustomers(workspaceId), [workspaceId]);
  const twin = phone.trim() ? others?.find((c) => c.id !== customer?.id && c.phone && samePhone(c.phone, phone)) : undefined;
  const badEmail = Boolean(email.trim()) && !EMAIL.test(email.trim());

  const save = async () => {
    if (!canEdit) return;
    setTried(true);
    if (!name.trim() || badEmail) return;
    setSaving(true);
    try {
      const fields = { name, phone, email };
      let id = customer?.id;
      if (id) await updateCustomer(id, fields);
      else id = (await createCustomer(workspaceId, fields)).id;
      await logActivity(customer ? 'update' : 'create', 'customer', t(customer ? 'log.updated' : 'log.created', { name: name.trim() }), id);
      toast.success(t('form.saved', { name: name.trim() }));
      onClose();
      onSaved?.(id);
    } catch (error) {
      console.error('Customer was not saved:', error);
      toast.error(t('error.save'));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={t(customer ? 'form.editTitle' : 'form.newTitle')}
      onClose={onClose}
      onSubmit={save}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canEdit}>{t(customer ? 'form.save' : 'form.add')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('form.name')} required error={tried && !name.trim() ? t('form.nameMissing') : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        <Field label={t('form.phone')}>
          <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" />
        </Field>
        {twin && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="alert">{t('form.phoneTaken', { name: twin.name })}</p>}
        <Field label={t('form.email')} error={tried && badEmail ? t('form.emailInvalid') : undefined}>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </Field>
      </div>
    </Modal>
  );
};
