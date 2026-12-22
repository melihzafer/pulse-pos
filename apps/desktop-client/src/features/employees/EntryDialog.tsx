import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { TimeClockService, logActivity, type LocalTimeClockEntry } from '@pulse/core-logic';
import { Button, Field, Input, Modal } from '../../components/ui';
import { formatTime, toDateInput } from '../../lib/format';
import { usePermission } from '../../hooks/usePermission';
import { weekdayDate } from './shared';

/** Value of a datetime-local input, in this computer's time */
const toLocalInput = (iso?: string) => {
  if (!iso) return '';
  const date = new Date(iso);
  return `${toDateInput(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

/** Fixes a wrong or forgotten time. A note says why, and approval starts over. */
export const EntryDialog: React.FC<{ entry: LocalTimeClockEntry; name: string; onClose: () => void }> = ({ entry, name, onClose }) => {
  const { t } = useTranslation('staff');
  const canManage = usePermission('employees.manage');
  const [clockIn, setClockIn] = useState(() => toLocalInput(entry.clock_in));
  const [clockOut, setClockOut] = useState(() => toLocalInput(entry.clock_out));
  /** null until typed, so a running break keeps being counted up to the end time */
  const [typedBreak, setTypedBreak] = useState<string | null>(null);
  const [breakStart] = useState(() => (entry.clock_out ? undefined : TimeClockService.runningBreak(entry.id)));
  const [openedAt] = useState(() => Date.now());
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ clockIn?: string; clockOut?: string; breakText?: string; note?: string }>({});
  const [saving, setSaving] = useState(false);

  const endsAt = clockOut ? new Date(clockOut).getTime() : openedAt;
  const runningMinutes = breakStart ? Math.max(0, Math.round((endsAt - new Date(breakStart).getTime()) / 60_000)) || 0 : 0;
  const breakText = typedBreak ?? String(entry.break_minutes + runningMinutes);

  const save = async () => {
    if (!canManage) return;
    const found: typeof errors = {};
    const start = new Date(clockIn);
    const end = clockOut ? new Date(clockOut) : null;
    const minutes = /^\d+$/.test(breakText.trim()) ? Number(breakText) : NaN;
    if (!clockIn) found.clockIn = t('entry.startRequired');
    else if (start > new Date()) found.clockIn = t('entry.future');
    if (!end && entry.clock_out) found.clockOut = t('entry.endRequired');
    else if (end && !(end > start)) found.clockOut = t('entry.endBeforeStart');
    else if (end && end > new Date()) found.clockOut = t('entry.future');
    if (Number.isNaN(minutes) || minutes * 60_000 > (end ?? new Date()).getTime() - start.getTime()) found.breakText = t('entry.badBreak');
    if (!note.trim()) found.note = t('entry.noteRequired');
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSaving(true);
    try {
      // An untouched field keeps its stored value, seconds included
      await TimeClockService.updateEntry(entry.id, {
        clockIn: clockIn === toLocalInput(entry.clock_in) ? undefined : start.toISOString(),
        clockOut: end && clockOut !== toLocalInput(entry.clock_out) ? end.toISOString() : undefined,
        breakMinutes: typedBreak === null ? undefined : minutes,
        notes: note.trim(),
      });
      toast.success(t('entry.saved', { name }));
      const times = `${formatTime(start)} – ${end ? formatTime(end) : '…'}`;
      await logActivity('update', 'time_entry', t('history.corrected', { name, date: weekdayDate(start), times, note: note.trim() }), entry.id);
      onClose();
    } catch (error) {
      console.error(error);
      toast.error(t('error.failed'));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={t('entry.title')}
      description={t('entry.about', { name, date: weekdayDate(entry.clock_in) })}
      onClose={onClose}
      onSubmit={save}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canManage}>{t('entry.save')}</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('clock.in')} required error={errors.clockIn}>
          <Input type="datetime-local" value={clockIn} onChange={(e) => setClockIn(e.target.value)} />
        </Field>
        <Field label={t('clock.out')} error={errors.clockOut} hint={entry.clock_out ? undefined : t('entry.stillWorking')}>
          <Input type="datetime-local" value={clockOut} onChange={(e) => setClockOut(e.target.value)} />
        </Field>
        <Field label={t('clock.breakMinutes')} error={errors.breakText} hint={breakStart ? t('entry.breakRunning', { time: formatTime(breakStart) }) : undefined}>
          <Input inputMode="numeric" value={breakText} onChange={(e) => setTypedBreak(e.target.value)} />
        </Field>
        <Field label={t('entry.note')} required error={errors.note} hint={t('entry.noteHint')}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
        </Field>
      </div>
    </Modal>
  );
};
