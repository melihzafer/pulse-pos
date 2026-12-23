import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, CheckCheck, Clock, Download, Pencil } from 'lucide-react';
import { TimeClockService, db, logActivity, useSettingsStore, type LocalTimeClockEntry } from '@pulse/core-logic';
import { Badge, Button, DataTable, EmptyState, IconButton, Panel, Select, StatStrip, confirm, type Column } from '../../components/ui';
import { formatTime, toDateInput } from '../../lib/format';
import { usePermission } from '../../hooks/usePermission';
import { EntryDialog } from './EntryDialog';
import { actorId, addDays, durationText, weekdayDate } from './shared';
import { onBreakSince, overtimeMinutes, workedMinutes } from './hours';

type Entry = LocalTimeClockEntry & { name: string };
interface Total { id: string; name: string; days: number; minutes: number; overtime: number; waiting: number }

/** Everyone's hours of one week, for whoever checks them and pays them */
export const TeamHours: React.FC<{ weekStart: Date; now: Date }> = ({ weekStart, now }) => {
  const { t } = useTranslation('staff');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canCorrect = usePermission('employees.manage');
  const canApprove = usePermission('employees.approve_time');
  const canExport = usePermission('reports.export');
  const [personId, setPersonId] = useState('');
  const [editing, setEditing] = useState<Entry | null>(null);
  const [busy, setBusy] = useState(false);

  const data = useLiveQuery(async () => {
    const [all, users, cashiers] = await Promise.all([
      db.time_clock_entries.where('workspace_id').equals(workspaceId).filter((e) => !e._deleted).toArray(),
      db.users.toArray(),
      db.cashiers.toArray(),
    ]);
    const names = new Map([...cashiers, ...users].map((p) => [p.id, p.full_name || p.username]));
    const named = all.map((e) => ({ ...e, name: names.get(e.user_id) ?? t('log.unknownPerson') }));
    const from = weekStart.toISOString();
    const to = addDays(weekStart, 7).toISOString();
    return {
      working: named.filter((e) => !e.clock_out).sort((a, b) => a.name.localeCompare(b.name)),
      week: named.filter((e) => e.clock_in >= from && e.clock_in < to).sort((a, b) => b.clock_in.localeCompare(a.clock_in)),
    };
  }, [workspaceId, weekStart, t]);

  const week = data?.week ?? [];
  const people = [...new Map(week.map((e) => [e.user_id, e.name]))].sort((a, b) => a[1].localeCompare(b[1]));
  // The chosen person may have no entries in this week; the list then shows everyone, as the select says
  const selected = people.some(([id]) => id === personId) ? personId : '';
  const shown = selected ? week.filter((e) => e.user_id === selected) : week;
  const pending = shown.filter((e) => e.clock_out && !e.is_approved);
  const totals: Total[] = people.map(([id, name]) => {
    const own = week.filter((e) => e.user_id === id);
    return {
      id,
      name,
      days: new Set(own.map((e) => toDateInput(new Date(e.clock_in)))).size,
      minutes: own.reduce((sum, e) => sum + workedMinutes(e, now), 0),
      overtime: overtimeMinutes(own, now),
      waiting: own.filter((e) => e.clock_out && !e.is_approved).length,
    };
  });

  const approve = async (entries: Entry[]) => {
    if (!canApprove) return;
    const approver = actorId();
    if (!approver) return;
    setBusy(true);
    try {
      await db.transaction('rw', db.time_clock_entries, async () => {
        for (const entry of entries) await TimeClockService.approveEntry(entry.id, approver);
      });
      const what = entries.length === 1
        ? t('history.approvedOne', { name: entries[0].name, date: weekdayDate(entries[0].clock_in) })
        : t('history.approvedMany', { count: entries.length });
      toast.success(what);
      await logActivity('update', 'time_entry', what, entries.length === 1 ? entries[0].id : undefined);
    } catch (error) {
      console.error(error);
      toast.error(t('error.failed'));
    } finally {
      setBusy(false);
    }
  };

  const approveAll = async () => {
    if (!canApprove) return;
    if (await confirm({ title: t('clock.approveAllTitle', { count: pending.length }), message: t('clock.approveAllMessage'), confirmLabel: t('clock.approve') })) {
      await approve(pending);
    }
  };

  const exportCsv = () => {
    // A leading = + - @ would run as a formula in a spreadsheet
    const cell = (value: string) => `"${(/^\s*[=+\-@]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;
    const rows = [
      [t('clock.person'), t('clock.day'), t('clock.in'), t('clock.out'), t('clock.breakMinutes'), t('clock.hoursDecimal'), t('clock.approved')],
      ...[...shown].reverse().map((e) => [
        e.name,
        toDateInput(new Date(e.clock_in)),
        formatTime(e.clock_in),
        e.clock_out ? formatTime(e.clock_out) : '',
        String(e.break_minutes),
        (workedMinutes(e, now) / 60).toFixed(2),
        t(e.is_approved ? 'clock.yes' : 'clock.no'),
      ]),
    ];
    const url = URL.createObjectURL(new Blob([`﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `hours-${toDateInput(weekStart)}.csv`;
    link.click();
    // Electron reads the data after the click returns
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const status = (e: Entry) => {
    if (!e.clock_out) return <Badge tone="accent">{t(onBreakSince(e) ? 'clock.onBreak' : 'clock.running')}</Badge>;
    return <Badge tone={e.is_approved ? 'good' : 'neutral'}>{t(e.is_approved ? 'clock.approved' : 'clock.waiting')}</Badge>;
  };

  const personColumn: Column<Entry> = { key: 'name', header: t('clock.person'), sortValue: (e) => e.name, cell: (e) => <span className="font-medium">{e.name}</span> };
  const workingColumns: Column<Entry>[] = [
    personColumn,
    { key: 'since', header: t('clock.since'), align: 'right', cell: (e) => (toDateInput(new Date(e.clock_in)) === toDateInput(now) ? formatTime(e.clock_in) : `${weekdayDate(e.clock_in)}, ${formatTime(e.clock_in)}`) },
    { key: 'hours', header: t('clock.hours'), align: 'right', cell: (e) => durationText(workedMinutes(e, now), t) },
    { key: 'status', header: t('users.status'), cell: status },
  ];
  const totalColumns: Column<Total>[] = [
    { key: 'name', header: t('clock.person'), sortValue: (r) => r.name, cell: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'days', header: t('clock.days'), align: 'right', sortValue: (r) => r.days, cell: (r) => r.days },
    { key: 'hours', header: t('clock.hours'), align: 'right', sortValue: (r) => r.minutes, cell: (r) => durationText(r.minutes, t) },
    { key: 'overtime', header: t('clock.overtime'), align: 'right', sortValue: (r) => r.overtime, cell: (r) => durationText(r.overtime, t) },
    { key: 'waiting', header: t('clock.waiting'), align: 'right', sortValue: (r) => r.waiting, cell: (r) => r.waiting },
  ];
  const entryColumns: Column<Entry>[] = [
    personColumn,
    { key: 'day', header: t('clock.day'), sortValue: (e) => e.clock_in, cell: (e) => weekdayDate(e.clock_in) },
    { key: 'in', header: t('clock.in'), align: 'right', cell: (e) => formatTime(e.clock_in) },
    { key: 'out', header: t('clock.out'), align: 'right', cell: (e) => (e.clock_out ? formatTime(e.clock_out) : '–') },
    { key: 'break', header: t('clock.break'), align: 'right', cell: (e) => durationText(e.break_minutes, t) },
    { key: 'hours', header: t('clock.hours'), align: 'right', cell: (e) => durationText(workedMinutes(e, now), t) },
    { key: 'status', header: t('users.status'), cell: (e) => <div className="flex items-center gap-2">{status(e)}{e.notes && <span className="max-w-48 truncate text-ink-faint" title={e.notes}>{e.notes}</span>}</div> },
  ];

  const correct = (e: Entry) => <IconButton icon={Pencil} label={t('clock.correct')} onClick={() => setEditing(e)} />;

  return (
    <>
      <StatStrip
        stats={[
          { label: t('clock.workingNow'), value: data?.working.length ?? 0 },
          { label: t('clock.teamHours'), value: durationText(totals.reduce((sum, r) => sum + r.minutes, 0), t) },
          { label: t('clock.toApprove'), value: totals.reduce((sum, r) => sum + r.waiting, 0) },
        ]}
      />

      <Panel title={t('clock.workingNow')} flush>
        <DataTable
          caption={t('clock.workingNow')}
          columns={workingColumns}
          rows={data?.working ?? []}
          rowKey={(e) => e.id}
          actions={canCorrect ? correct : undefined}
          loading={!data}
          empty={<p className="px-4 py-4 text-sm text-ink-muted">{t('clock.nobody')}</p>}
        />
      </Panel>

      {totals.length > 0 && (
        <Panel title={t('clock.byPerson')} flush>
          <DataTable caption={t('clock.byPerson')} columns={totalColumns} rows={totals} rowKey={(r) => r.id} empty={null} />
        </Panel>
      )}

      <Panel
        title={t('clock.entries')}
        flush
        actions={
          <>
            <Select aria-label={t('clock.person')} value={selected} onChange={(e) => setPersonId(e.target.value)} className="w-44">
              <option value="">{t('clock.everyone')}</option>
              {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </Select>
            {canExport && <Button size="sm" icon={Download} disabled={shown.length === 0} onClick={exportCsv}>{t('clock.export')}</Button>}
            {canApprove && <Button size="sm" icon={CheckCheck} disabled={pending.length === 0} loading={busy} onClick={approveAll}>{t('clock.approveAll', { count: pending.length })}</Button>}
          </>
        }
      >
        <DataTable
          caption={t('clock.entries')}
          columns={entryColumns}
          rows={shown}
          rowKey={(e) => e.id}
          loading={!data}
          actions={canCorrect || canApprove ? (e) => (
            <>
              {canApprove && <IconButton icon={Check} label={t('clock.approve')} disabled={!e.clock_out || e.is_approved || busy} onClick={() => approve([e])} />}
              {canCorrect && correct(e)}
            </>
          ) : undefined}
          empty={<EmptyState icon={Clock} title={t('clock.emptyWeek')} hint={t('clock.emptyTeamHint')} />}
        />
      </Panel>

      {editing && <EntryDialog entry={editing} name={editing.name} onClose={() => setEditing(null)} />}
    </>
  );
};
