import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Copy } from 'lucide-react';
import {
  AuthService, DEFAULT_PERMISSIONS, PERMISSION_KEYS, StaffError, logActivity, repairPermissions, signedInPerson, useSettingsStore, type LocalRole,
} from '@pulse/core-logic';
import { Button, Field, Input, Modal } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { staffErrorText } from './shared';

export interface RoleDraft {
  /** Missing for a new or duplicated role */
  role?: LocalRole;
  name: string;
  description: string;
  permissions: string[];
}

const GROUPS = [...new Set(DEFAULT_PERMISSIONS.map((p) => p.category))];
const textKey = (permission: string) => permission.replace('.', '_');

export const RoleDialog: React.FC<{ draft: RoleDraft; onClose: () => void; onDuplicate: () => void }> = ({ draft, onClose, onDuplicate }) => {
  const { t } = useTranslation('staff');
  const canManage = usePermission('settings.roles');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const { role } = draft;
  const readOnly = Boolean(role?.is_system);
  const repair = repairPermissions(draft.permissions);
  const [name, setName] = useState(draft.name);
  const [description, setDescription] = useState(draft.description);
  const [allowed, setAllowed] = useState(() => new Set(role?.is_system && role.name === 'Admin' ? PERMISSION_KEYS : repair.permissions));
  const [nameError, setNameError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const toggle = (keys: string[], on: boolean) =>
    setAllowed((current) => {
      const next = new Set(current);
      keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
      return next;
    });

  const save = async () => {
    if (!canManage) return;
    if (readOnly) return;
    if (!name.trim()) {
      setNameError(t('error.NAME_REQUIRED'));
      return;
    }
    const permissions = PERMISSION_KEYS.filter((k) => allowed.has(k));
    setSaving(true);
    try {
      if (role) {
        await AuthService.updateRole(role.id, { name, description: description.trim(), permissions }, signedInPerson()?.id);
        await logActivity('permission_change', 'role', t('history.roleSaved', { name: name.trim(), count: permissions.length }), role.id);
      } else {
        const created = await AuthService.createRole({ workspaceId, name, description: description.trim(), permissions }, undefined, undefined, signedInPerson()?.id);
        await logActivity('create', 'role', t('history.roleAdded', { name: created.name, count: permissions.length }), created.id);
      }
      toast.success(t('roles.saved', { name: name.trim() }));
      onClose();
    } catch (error) {
      const text = staffErrorText(error, t);
      if (error instanceof StaffError && error.code === 'ROLE_NAME_TAKEN') setNameError(text);
      else toast.error(text);
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="lg"
      title={readOnly ? draft.name : role ? t('roles.editTitle', { name: draft.name }) : t('roles.add')}
      description={readOnly ? t('roles.readOnly') : undefined}
      onClose={onClose}
      onSubmit={save}
      dismissible={!saving}
      footer={
        readOnly ? (
          <>
            <Button onClick={onClose}>{t('close')}</Button>
            <Button data-autofocus variant="primary" icon={Copy} onClick={onDuplicate}>{t('roles.duplicateToChange')}</Button>
          </>
        ) : (
          <>
            <span className="mr-auto text-sm text-ink-muted">{t('roles.ofTotal', { count: allowed.size, total: PERMISSION_KEYS.length })}</span>
            <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
            <Button type="submit" variant="primary" loading={saving} disabled={!canManage}>{t('roles.save')}</Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        {!readOnly && repair.unknown.length > 0 && (
          <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">{t('roles.repair', { count: repair.unknown.length })}</p>
        )}
        {!readOnly && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('roles.name')} required error={nameError}>
              <Input value={name} onChange={(e) => { setName(e.target.value); setNameError(undefined); }} autoComplete="off" />
            </Field>
            <Field label={t('roles.description')}>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} autoComplete="off" />
            </Field>
          </div>
        )}

        {GROUPS.map((group) => {
          const keys = DEFAULT_PERMISSIONS.filter((p) => p.category === group).map((p) => p.key);
          const all = keys.every((k) => allowed.has(k));
          return (
            <fieldset key={group} disabled={readOnly} className="border-t border-line pt-3">
              <legend className="sr-only">{t(`group.${group}`)}</legend>
              <div className="flex items-center justify-between gap-4">
                <h3 className="text-base font-semibold text-ink" aria-hidden>{t(`group.${group}`)}</h3>
                {!readOnly && (
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-muted">
                    <input type="checkbox" className="h-4 w-4 accent-accent" checked={all} onChange={(e) => toggle(keys, e.target.checked)} />
                    {t('roles.wholeGroup')}
                  </label>
                )}
              </div>
              <div className="mt-2 grid gap-x-6 sm:grid-cols-2">
                {keys.map((key) => (
                  <label key={key} className={`flex gap-3 rounded-lg py-1.5 ${readOnly ? '' : 'cursor-pointer'}`}>
                    <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-accent" checked={allowed.has(key)} onChange={(e) => toggle([key], e.target.checked)} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink">{t(`perm.${textKey(key)}.name`)}</span>
                      <span className="block text-sm text-ink-faint">{t(`perm.${textKey(key)}.about`)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
    </Modal>
  );
};
