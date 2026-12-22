import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  AuthService, MIN_STAFF_PASSWORD_LENGTH, StaffError, isAdminRole, isValidPin, isWeakPin, logActivity, useSettingsStore,
  type LocalRole, type LocalUser,
} from '@pulse/core-logic';
import { Button, Field, Input, Modal, Select } from '../../components/ui';
import { parseAmount } from '../../lib/format';
import { useAnyPermission } from '../../hooks/usePermission';
import { SecretInput } from '../auth/SecretInput';
import { actorId, roleName, staffErrorText } from './shared';

interface Props {
  user?: LocalUser;
  roles: LocalRole[];
  iAmAdmin: boolean;
  isSelf: boolean;
  onClose: () => void;
}

type Errors = Partial<Record<'fullName' | 'username' | 'roleId' | 'email' | 'pin' | 'pinRepeat' | 'password' | 'passwordRepeat' | 'hourlyRate' | 'commission', string>>;

/** Suggests a sign-in name from the first name, without accents or spaces */
const suggestUsername = (name: string) =>
  (name.trim().split(/\s+/)[0] ?? '').toLocaleLowerCase('en').replace(/ı/g, 'i').normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');

export const UserDialog: React.FC<Props> = ({ user, roles, iAmAdmin, isSelf, onClose }) => {
  const { t } = useTranslation('staff');
  const canManage = useAnyPermission(['settings.users', 'employees.manage']);
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const defaultRole = roles.find((r) => r.is_system && r.name === 'Cashier')?.id ?? '';
  const [form, setForm] = useState({
    fullName: user?.full_name ?? '',
    username: user?.username ?? '',
    roleId: user?.role_id ?? defaultRole,
    email: user?.email ?? '',
    pin: '',
    pinRepeat: '',
    password: '',
    passwordRepeat: '',
    hourlyRate: user?.hourly_rate != null ? String(user.hourly_rate) : '',
    commission: user?.commission_rate ? String(user.commission_rate) : '',
  });
  const [usernameTouched, setUsernameTouched] = useState(Boolean(user));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  const set = (key: keyof typeof form) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };
  const setName = (fullName: string) => {
    setForm((f) => ({ ...f, fullName, username: usernameTouched ? f.username : suggestUsername(fullName) }));
    setErrors((e) => ({ ...e, fullName: undefined, ...(usernameTouched ? {} : { username: undefined }) }));
  };

  const validate = (): Errors => {
    const found: Errors = {};
    if (!form.fullName.trim()) found.fullName = t('error.NAME_REQUIRED');
    const username = form.username.trim();
    if (username !== user?.username && (username.length < 3 || /\s/.test(username))) found.username = t('error.USERNAME_SHORT');
    if (!form.roleId || !roles.some((r) => r.id === form.roleId)) found.roleId = t('error.ROLE_REQUIRED');
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) found.email = t('userForm.badEmail');
    if (!user) {
      if (!isValidPin(form.pin)) found.pin = t('error.PIN_FORMAT');
      else if (isWeakPin(form.pin)) found.pin = t('error.PIN_WEAK');
      if (form.pinRepeat !== form.pin) found.pinRepeat = t('userForm.pinDiffers');
      if (form.password && form.password.length < MIN_STAFF_PASSWORD_LENGTH) found.password = t('error.PASSWORD_SHORT');
      if (form.passwordRepeat !== form.password) found.passwordRepeat = t('userForm.passwordDiffers');
    }
    if (form.hourlyRate.trim() && Number.isNaN(parseAmount(form.hourlyRate))) found.hourlyRate = t('userForm.badRate');
    const commission = parseAmount(form.commission || '0');
    if (Number.isNaN(commission) || commission > 100) found.commission = t('userForm.badCommission');
    return found;
  };

  const save = async () => {
    if (!canManage) return;
    const found = validate();
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;

    const name = form.fullName.trim();
    const hourlyRate = form.hourlyRate.trim() ? parseAmount(form.hourlyRate) : undefined;
    const commissionRate = parseAmount(form.commission || '0');
    setSaving(true);
    try {
      if (user) {
        await AuthService.updateUser(user.id, {
          fullName: name,
          username: form.username,
          roleId: form.roleId,
          email: form.email || null,
          hourlyRate: hourlyRate ?? null,
          commissionRate,
        }, actorId());
        toast.success(t('users.saved', { name }));
        const roleChanged = form.roleId !== user.role_id;
        await logActivity(
          roleChanged ? 'permission_change' : 'update',
          'user',
          roleChanged ? t('history.roleChanged', { name, role: roleName(roles.find((r) => r.id === form.roleId), t) }) : t('history.userSaved', { name }),
          user.id,
        );
      } else {
        const created = await AuthService.createUser({
          workspaceId,
          fullName: name,
          username: form.username,
          roleId: form.roleId,
          email: form.email,
          pin: form.pin,
          password: form.password || undefined,
          hourlyRate,
          commissionRate,
        }, actorId());
        toast.success(t('users.added', { name, username: created.username }));
        await logActivity('create', 'user', t('history.userAdded', { name }), created.id);
      }
      onClose();
    } catch (error) {
      const text = staffErrorText(error, t);
      if (error instanceof StaffError && error.code.startsWith('USERNAME')) setErrors({ username: text });
      else toast.error(text);
      setSaving(false);
    }
  };

  const assignable = roles.filter((r) => iAmAdmin || !isAdminRole(r) || r.id === user?.role_id);

  return (
    <Modal
      open
      size="lg"
      title={user ? t('userForm.editTitle', { name: user.full_name || user.username }) : t('users.add')}
      onClose={onClose}
      onSubmit={save}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canManage}>{user ? t('save') : t('users.add')}</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('userForm.fullName')} required error={errors.fullName}>
          <Input value={form.fullName} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        <Field label={t('users.username')} required error={errors.username} hint={t('userForm.usernameHint')}>
          <Input value={form.username} onChange={(e) => { setUsernameTouched(true); set('username')(e.target.value); }} autoComplete="off" />
        </Field>
        <Field label={t('users.role')} required error={errors.roleId} hint={isSelf ? t('userForm.ownRole') : undefined}>
          <Select value={form.roleId} disabled={isSelf} onChange={(e) => set('roleId')(e.target.value)}>
            <option value="">{t('userForm.chooseRole')}</option>
            {assignable.map((r) => <option key={r.id} value={r.id}>{roleName(r, t)}</option>)}
          </Select>
        </Field>
        <Field label={t('userForm.email')} error={errors.email}>
          <Input type="email" value={form.email} onChange={(e) => set('email')(e.target.value)} autoComplete="off" />
        </Field>
        {!user && (
          <>
            <Field label={t('userForm.pin')} required error={errors.pin} hint={t('userForm.pinHint')}>
              <SecretInput pin value={form.pin} onChange={set('pin')} />
            </Field>
            <Field label={t('userForm.pinRepeat')} required error={errors.pinRepeat}>
              <SecretInput pin value={form.pinRepeat} onChange={set('pinRepeat')} />
            </Field>
            <Field label={t('userForm.password')} error={errors.password} hint={t('userForm.passwordHint')}>
              <SecretInput value={form.password} onChange={set('password')} />
            </Field>
            <Field label={t('userForm.passwordRepeat')} error={errors.passwordRepeat}>
              <SecretInput value={form.passwordRepeat} onChange={set('passwordRepeat')} />
            </Field>
          </>
        )}
        <Field label={t('userForm.hourlyRate')} error={errors.hourlyRate}>
          <Input inputMode="decimal" value={form.hourlyRate} onChange={(e) => set('hourlyRate')(e.target.value)} autoComplete="off" />
        </Field>
        <Field label={t('userForm.commission')} error={errors.commission} hint={t('userForm.commissionHint')}>
          <Input inputMode="decimal" value={form.commission} onChange={(e) => set('commission')(e.target.value)} autoComplete="off" />
        </Field>
      </div>
    </Modal>
  );
};
