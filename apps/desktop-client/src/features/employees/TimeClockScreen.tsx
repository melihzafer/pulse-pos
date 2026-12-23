import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, Clock, Coffee, LogIn, LogOut, UserPlus } from 'lucide-react';
import { TimeClockService, db, logActivity, usePerson, useSettingsStore, type LocalTimeClockEntry } from '@pulse/core-logic';
import {
  Badge, Button, Card, DataTable, EmptyState, IconButton, Page, Segmented, StatStrip, type Column,
} from '../../components/ui';
import { formatDate, formatTime } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { useAnyPermission } from '../../hooks/usePermission';
import { TeamHours } from './TeamHours';
import { ColleagueClockDialog } from './ColleagueClockDialog';
import { addDays, durationText, startOfWeek, weekdayDate } from './shared';
import { onBreakSince, overtimeMinutes, workedMinutes } from './hours';

type Tab = 'mine' | 'team';

export const TimeClockScreen: React.FC<Partial<ScreenProps>> = () => {
  const { t } = useTranslation('staff');
  const canViewTeam = useAnyPermission(['employees.view', 'employees.timeclock', 'employees.approve_time', 'employees.manage']);
  const [tab, setTab] = useState<Tab>('mine');
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [colleague, setColleague] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 5000);
    return () => clearInterval(timer);
  }, []);

  const thisWeek = startOfWeek(now).getTime() === weekStart.getTime();

  return (
    <Page
      title={t('clock.title')}
      actions={<Button icon={UserPlus} onClick={() => setColleague(true)}>{t('clock.colleague')}</Button>}
      toolbar={
        <>
          {canViewTeam && (
            <Segmented<Tab> label={t('clock.title')} value={tab} onChange={setTab} options={[{ value: 'mine', label: t('clock.mine') }, { value: 'team', label: t('clock.team') }]} />
          )}
          <div className="ml-auto flex items-center gap-1">
            <span className="mr-2 text-sm text-ink-muted tabular-nums">{t('clock.range', { from: formatDate(weekStart), to: formatDate(addDays(weekStart, 6)) })}</span>
            <IconButton icon={ChevronLeft} label={t('clock.previousWeek')} onClick={() => setWeekStart((w) => addDays(w, -7))} />
            <Button size="sm" disabled={thisWeek} onClick={() => setWeekStart(startOfWeek(new Date()))}>{t('clock.thisWeek')}</Button>
            <IconButton icon={ChevronRight} label={t('clock.nextWeek')} disabled={thisWeek} onClick={() => setWeekStart((w) => addDays(w, 7))} />
          </div>
        </>
      }
    >
      {tab === 'team' && canViewTeam ? <TeamHours weekStart={weekStart} now={now} /> : <MyClock weekStart={weekStart} now={now} onChange={() => setNow(new Date())} />}
      {colleague && <ColleagueClockDialog onClose={() => { setColleague(false); setNow(new Date()); }} />}
    </Page>
  );
};

const MyClock: React.FC<{ weekStart: Date; now: Date; onChange: () => void }> = ({ weekStart, now, onChange }) => {
  const { t } = useTranslation('staff');
  const person = usePerson();
  const { workspaceId, locationId } = useSettingsStore();
  const [busy, setBusy] = useState(false);

  const data = useLiveQuery(async () => {
    if (!person) return undefined;
    const mine = await db.time_clock_entries.where('user_id').equals(person.id).filter((e) => !e._deleted).toArray();
    const from = weekStart.toISOString();
    const to = addDays(weekStart, 7).toISOString();
    const todayStart = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
    return {
      open: mine.find((e) => !e.clock_out),
      week: mine.filter((e) => e.clock_in >= from && e.clock_in < to).sort((a, b) => b.clock_in.localeCompare(a.clock_in)),
      // Today and this week keep counting even while an older week is shown
      today: mine.filter((e) => e.clock_in >= todayStart),
      current: mine.filter((e) => e.clock_in >= startOfWeek(new Date()).toISOString()),
    };
  }, [person?.id, weekStart]);

  if (!person) return null;

  const open = data?.open;
  const breakStart = open ? onBreakSince(open) : undefined;
  const sum = (entries: LocalTimeClockEntry[]) => entries.reduce((total, e) => total + workedMinutes(e, now), 0);

  const act = async (run: () => Promise<unknown>, done: string, log?: { action: 'clock_in' | 'clock_out'; text: string }) => {
    setBusy(true);
    try {
      await run();
      toast.success(done);
      if (log) await logActivity(log.action, 'time_entry', log.text);
    } catch (error) {
      console.error(error);
      toast.error(t('error.failed'));
    } finally {
      setBusy(false);
      onChange();
    }
  };

  const clockIn = () => act(
    () => TimeClockService.clockIn(person.id, workspaceId, locationId || undefined),
    t('clock.clockedIn', { name: person.name }),
    { action: 'clock_in', text: t('history.clockIn', { name: person.name }) },
  );
  const clockOut = () => act(
    () => TimeClockService.clockOut(person.id),
    t('clock.clockedOut', { name: person.name }),
    { action: 'clock_out', text: t('history.clockOut', { name: person.name }) },
  );

  const columns: Column<LocalTimeClockEntry>[] = [
    { key: 'day', header: t('clock.day'), cell: (e) => weekdayDate(e.clock_in) },
    { key: 'in', header: t('clock.in'), align: 'right', cell: (e) => formatTime(e.clock_in) },
    { key: 'out', header: t('clock.out'), align: 'right', cell: (e) => (e.clock_out ? formatTime(e.clock_out) : '–') },
    { key: 'break', header: t('clock.break'), align: 'right', cell: (e) => durationText(e.break_minutes, t) },
    { key: 'hours', header: t('clock.hours'), align: 'right', cell: (e) => durationText(workedMinutes(e, now), t) },
    {
      key: 'status',
      header: t('users.status'),
      cell: (e) => (
        <div className="flex items-center gap-2">
          <Badge tone={!e.clock_out ? 'accent' : e.is_approved ? 'good' : 'neutral'}>{t(!e.clock_out ? 'clock.running' : e.is_approved ? 'clock.approved' : 'clock.waiting')}</Badge>
          {e.notes && <span className="text-ink-faint">{e.notes}</span>}
        </div>
      ),
    },
  ];

  return (
    <>
      <Card className="flex flex-wrap items-center justify-between gap-4" padding="lg">
        <div>
          <p className="text-3xl font-semibold tabular-nums text-ink">{formatTime(now)}</p>
          <p className="mt-1 text-base text-ink-muted" role="status">
            {!data ? ' ' : breakStart ? t('clock.onBreakSince', { name: person.name, time: formatTime(breakStart) })
              : open ? t('clock.workingSince', { name: person.name, time: formatTime(open.clock_in) })
                : t('clock.notClockedIn', { name: person.name })}
          </p>
        </div>
        {data && (
          <div className="flex flex-wrap gap-3">
            {!open && <Button size="xl" variant="primary" icon={LogIn} loading={busy} onClick={clockIn}>{t('clock.clockIn')}</Button>}
            {open && !breakStart && (
              <Button size="xl" icon={Coffee} disabled={busy} onClick={() => act(() => TimeClockService.startBreak(person.id), t('clock.breakStarted'))}>{t('clock.startBreak')}</Button>
            )}
            {open && breakStart && (
              <Button size="xl" variant="primary" icon={Coffee} disabled={busy} onClick={() => act(() => TimeClockService.endBreak(person.id), t('clock.breakEnded'))}>{t('clock.endBreak')}</Button>
            )}
            {open && <Button size="xl" variant={breakStart ? 'secondary' : 'primary'} icon={LogOut} loading={busy} onClick={clockOut}>{t('clock.clockOut')}</Button>}
          </div>
        )}
      </Card>

      {data && (
        <StatStrip
          stats={[
            { label: t('clock.today'), value: durationText(sum(data.today), t) },
            { label: t('clock.weekTotal'), value: durationText(sum(data.current), t) },
            { label: t('clock.weekBreaks'), value: durationText(data.current.reduce((total, e) => total + e.break_minutes, 0), t) },
            { label: t('clock.weekOvertime'), value: durationText(overtimeMinutes(data.current, now), t) },
          ]}
        />
      )}

      <Card padding="none">
        <DataTable
          caption={t('clock.mine')}
          columns={columns}
          rows={data?.week ?? []}
          rowKey={(e) => e.id}
          loading={!data}
          empty={<EmptyState icon={Clock} title={t('clock.emptyWeek')} hint={t('clock.emptyWeekHint')} />}
        />
      </Card>
    </>
  );
};
