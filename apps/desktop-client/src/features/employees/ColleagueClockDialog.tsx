import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AuthService, LoginLockedError, TimeClockService, db, usePerson, useSettingsStore } from '@pulse/core-logic';
import { Button, Field, Modal, Select } from '../../components/ui';
import { formatTime } from '../../lib/format';
import { SecretInput } from '../auth/SecretInput';
import { useLockout } from '../auth/useLockout';

/** Lets a colleague clock in or out with their own PIN, without signing anyone out */
export const ColleagueClockDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useTranslation('staff');
  const me = usePerson();
  const { workspaceId, locationId } = useSettingsStore();
  const [personId, setPersonId] = useState('');
  const [pin, setPin] = useState('');
  const [errors, setErrors] = useState<{ person?: string; pin?: string }>({});
  const [saving, setSaving] = useState(false);
  const [secondsLeft, lockUntil] = useLockout();

  const people = useLiveQuery(async () => {
    const [users, cashiers] = await Promise.all([db.users.toArray(), db.cashiers.toArray()]);
    return [...users, ...cashiers]
      .filter((p) => p.is_active && !p._deleted && p.id !== me?.id)
      .map((p) => ({ id: p.id, name: p.full_name || p.username }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [me?.id]);
  const open = useLiveQuery(
    async () => (personId ? (await db.time_clock_entries.where('user_id').equals(personId).filter((e) => !e.clock_out && !e._deleted).first()) ?? null : null),
    [personId],
  );

  const submit = async () => {
    if (secondsLeft) return;
    const person = people?.find((p) => p.id === personId);
    if (!person || open === undefined) {
      setErrors({ person: t('clock.choosePerson') });
      return;
    }
    setSaving(true);
    try {
      if (!(await AuthService.verifyAccount(person.id, pin))) {
        setErrors({ pin: t('clock.wrongPin') });
        setPin('');
        setSaving(false);
        return;
      }
      const action = open ? 'clock_out' : 'clock_in';
      if (open) await TimeClockService.clockOut(person.id);
      else await TimeClockService.clockIn(person.id, workspaceId, locationId || undefined);
      toast.success(t(open ? 'clock.clockedOut' : 'clock.clockedIn', { name: person.name }));
      // The line belongs to the colleague, not to whoever is signed in
      await AuthService.logActivity(workspaceId, person.id, action, 'time_entry', undefined, t(open ? 'history.clockOut' : 'history.clockIn', { name: person.name }))
        .catch((error) => console.error(error));
      onClose();
    } catch (error) {
      if (error instanceof LoginLockedError) {
        setPin('');
        setErrors({});
        lockUntil(error.retryAt);
      } else {
        console.error(error);
        toast.error(t('error.failed'));
      }
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={t('clock.colleague')}
      onClose={onClose}
      onSubmit={submit}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!personId || pin.length === 0 || secondsLeft > 0}>{t(open ? 'clock.clockOut' : 'clock.clockIn')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('clock.person')} required error={errors.person} hint={open ? t('clock.since') + ' ' + formatTime(open.clock_in) : undefined}>
          <Select value={personId} onChange={(e) => { setPersonId(e.target.value); setPin(''); setErrors({}); lockUntil(0); }}>
            <option value="">{t('clock.choosePerson')}</option>
            {people?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label={t('clock.theirPin')} required error={secondsLeft ? t('login.locked', { count: secondsLeft }) : errors.pin}>
          <SecretInput pin value={pin} onChange={(v) => { setPin(v); setErrors({}); }} autoComplete="off" />
        </Field>
      </div>
    </Modal>
  );
};
