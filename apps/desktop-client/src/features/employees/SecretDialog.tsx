import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AuthService, MIN_STAFF_PASSWORD_LENGTH, isValidPin, isWeakPin, logActivity, type LocalUser } from '@pulse/core-logic';
import { Button, Field, Modal } from '../../components/ui';
import { useAnyPermission } from '../../hooks/usePermission';
import { SecretInput } from '../auth/SecretInput';
import { actorId, staffErrorText } from './shared';

/** Sets a new PIN or password for someone who forgot theirs */
export const SecretDialog: React.FC<{ kind: 'pin' | 'password'; user: LocalUser; onClose: () => void }> = ({ kind, user, onClose }) => {
  const { t } = useTranslation('staff');
  const canManage = useAnyPermission(['settings.users', 'employees.manage']);
  const pin = kind === 'pin';
  const [secret, setSecret] = useState('');
  const [repeat, setRepeat] = useState('');
  const [errors, setErrors] = useState<{ secret?: string; repeat?: string }>({});
  const [saving, setSaving] = useState(false);
  const name = user.full_name || user.username;

  const save = async () => {
    if (!canManage) return;
    const found: typeof errors = {};
    if (pin && !isValidPin(secret)) found.secret = t('error.PIN_FORMAT');
    else if (pin && isWeakPin(secret)) found.secret = t('error.PIN_WEAK');
    else if (!pin && secret.length < MIN_STAFF_PASSWORD_LENGTH) found.secret = t('error.PASSWORD_SHORT');
    if (repeat !== secret) found.repeat = t(pin ? 'userForm.pinDiffers' : 'userForm.passwordDiffers');
    setErrors(found);
    if (found.secret || found.repeat) return;

    setSaving(true);
    try {
      if (pin) await AuthService.resetPin(user.id, secret, actorId());
      else await AuthService.resetPassword(user.id, secret, actorId());
      toast.success(t(pin ? 'users.pinSaved' : 'users.passwordSaved', { name }));
      await logActivity('update', 'user', t(pin ? 'history.pinReset' : 'history.passwordReset', { name }), user.id);
      onClose();
    } catch (error) {
      toast.error(staffErrorText(error, t));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={t(pin ? 'users.resetPin' : 'users.resetPassword')}
      description={name}
      onClose={onClose}
      onSubmit={save}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canManage}>{t(pin ? 'users.savePin' : 'users.savePassword')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t(pin ? 'userForm.newPin' : 'userForm.newPassword')} required error={errors.secret} hint={t(pin ? 'userForm.pinHint' : 'userForm.passwordRule')}>
          <SecretInput pin={pin} value={secret} onChange={setSecret} />
        </Field>
        <Field label={t(pin ? 'userForm.pinRepeat' : 'userForm.passwordRepeat')} required error={errors.repeat}>
          <SecretInput pin={pin} value={repeat} onChange={setRepeat} />
        </Field>
      </div>
    </Modal>
  );
};
