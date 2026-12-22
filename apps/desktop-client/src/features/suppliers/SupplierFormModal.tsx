import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { SupplierService, logActivity, useSettingsStore, type LocalSupplier } from '@pulse/core-logic';
import { Button, confirm, Field, Input, Modal, Select, Textarea } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { PAYMENT_TERMS, readTerms, type Terms } from './supplierText';

interface SupplierFormModalProps {
  supplier?: LocalSupplier;
  onClose: () => void;
  onSaved: (supplierId: string) => void;
}

export function SupplierFormModal({ supplier, onClose, onSaved }: SupplierFormModalProps) {
  const { t } = useTranslation('purchasing');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canManage = usePermission('suppliers.manage');
  const [initial] = useState(() => ({
    name: supplier?.name ?? '',
    contact: supplier?.contact_person ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
    terms: (readTerms(supplier?.payment_terms) ?? 'net30') as Terms,
    lead: supplier?.lead_time_days === undefined ? '' : String(supplier.lead_time_days),
    notes: supplier?.notes ?? '',
  }));
  const [form, setForm] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);

  const set = (field: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [field]: e.target.value }));

  /** The name that was found on another supplier when saving */
  const [taken, setTaken] = useState('');
  const sameAs = (value: string) => value.trim().toLocaleLowerCase();
  const nameError = !form.name.trim() ? t('supplierForm.nameMissing')
    : sameAs(form.name) === taken ? t('supplierForm.nameTaken') : undefined;
  const emailError = form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) ? t('supplierForm.badEmail') : undefined;
  const leadError = form.lead.trim() && !(/^\d+$/.test(form.lead.trim()) && Number(form.lead) <= 365) ? t('supplierForm.badLead') : undefined;

  const close = async () => {
    const dirty = JSON.stringify(form) !== JSON.stringify(initial);
    if (dirty && !(await confirm({ title: t('supplierForm.discardTitle'), message: t('supplierForm.discardMessage'), confirmLabel: t('form.discard'), danger: true }))) return;
    onClose();
  };

  /** A second click in the same tick still sees the old state */
  const busy = useRef(false);

  const save = async () => {
    if (busy.current || !canManage) return;
    setSubmitted(true);
    if (nameError || emailError || leadError) return;
    busy.current = true;
    setSaving(true);
    const text = (value: string) => value.trim() || undefined;
    const data = {
      name: form.name.trim(),
      contact_person: text(form.contact),
      phone: text(form.phone),
      email: text(form.email),
      address: text(form.address),
      payment_terms: form.terms,
      lead_time_days: form.lead.trim() ? Number(form.lead) : undefined,
      notes: text(form.notes),
    };
    try {
      let id = supplier?.id;
      // A name that is left as it was is not questioned again
      if (sameAs(form.name) !== sameAs(initial.name) || !id) {
        const others = await SupplierService.getSuppliers(workspaceId);
        if (others.some((s) => s.id !== id && sameAs(s.name) === sameAs(form.name))) {
          setTaken(sameAs(form.name));
          busy.current = false;
          setSaving(false);
          return;
        }
      }
      if (id) await SupplierService.updateSupplier(id, data);
      // lead_time_days may stay unset, which the type does not say
      else id = (await SupplierService.createSupplier(workspaceId, { ...data, lead_time_days: data.lead_time_days as number, is_active: true })).id;
      const message = t('toast.supplierSaved', { name: data.name });
      void logActivity(supplier ? 'update' : 'create', 'supplier', message, id);
      toast.success(message);
      onSaved(id);
    } catch (error) {
      console.error('Saving the supplier failed:', error);
      toast.error(t('toast.saveFailed'));
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="md"
      title={supplier ? t('supplierForm.editTitle') : t('suppliers.add')}
      onClose={() => void close()}
      onSubmit={() => void save()}
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" onClick={() => void close()} disabled={saving}>{t('form.cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canManage}>{supplier ? t('supplierForm.save') : t('suppliers.add')}</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <Field className="col-span-2" label={t('supplierForm.name')} required error={submitted ? nameError : undefined}>
          <Input value={form.name} onChange={set('name')} />
        </Field>
        <Field label={t('suppliers.columns.contact')}>
          <Input value={form.contact} onChange={set('contact')} />
        </Field>
        <Field label={t('suppliers.columns.phone')}>
          <Input type="tel" value={form.phone} onChange={set('phone')} />
        </Field>
        <Field className="col-span-2" label={t('suppliers.columns.email')} error={submitted ? emailError : undefined}>
          <Input type="email" value={form.email} onChange={set('email')} />
        </Field>
        <Field className="col-span-2" label={t('supplierForm.address')}>
          <Input value={form.address} onChange={set('address')} />
        </Field>
        <Field label={t('suppliers.columns.terms')}>
          <Select value={form.terms} onChange={(e) => setForm((f) => ({ ...f, terms: e.target.value as Terms }))}>
            {PAYMENT_TERMS.map((term) => <option key={term} value={term}>{t(`terms.${term}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('supplierForm.lead')} hint={t('supplierForm.leadHint')} error={submitted ? leadError : undefined}>
          <Input inputMode="numeric" value={form.lead} onChange={set('lead')} />
        </Field>
        <Field className="col-span-2" label={t('supplierForm.notes')}>
          <Textarea value={form.notes} onChange={set('notes')} />
        </Field>
      </div>
    </Modal>
  );
}
