import { TimeClockService, type LocalTimeClockEntry } from '@pulse/core-logic';

export const onBreakSince = (entry: LocalTimeClockEntry) => (entry.clock_out ? undefined : TimeClockService.runningBreak(entry.id));

/** Paid minutes: stored for a finished shift, counted up to `now` for a running one */
export const workedMinutes = (entry: LocalTimeClockEntry, now: Date) => {
  if (entry.clock_out && entry.total_hours !== undefined) return entry.total_hours * 60;
  const end = entry.clock_out ? new Date(entry.clock_out) : now;
  const running = onBreakSince(entry);
  const pause = entry.break_minutes + (running ? (now.getTime() - new Date(running).getTime()) / 60_000 : 0);
  return Math.max(0, (end.getTime() - new Date(entry.clock_in).getTime()) / 60_000 - pause);
};

/** One person's overtime, counted per day */
export const overtimeMinutes = (entries: LocalTimeClockEntry[], now: Date) =>
  TimeClockService.dailyOvertimeMinutes(entries.map((e) => ({ clockIn: e.clock_in, minutes: workedMinutes(e, now) })));
