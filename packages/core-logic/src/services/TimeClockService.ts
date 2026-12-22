import { db, LocalTimeClockEntry } from '../database/dexieDb';
import type { TimeClockEntry } from '../types';

/**
 * The record only holds finished break minutes, so the start of a running break is kept
 * on this computer, keyed by the time entry.
 */
const BREAKS_KEY = 'pulse-running-breaks';

const readBreaks = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(BREAKS_KEY) ?? '{}');
  } catch {
    return {};
  }
};

const writeBreak = (entryId: string, startedAt: string | null) => {
  const breaks = readBreaks();
  if (startedAt) breaks[entryId] = startedAt;
  else delete breaks[entryId];
  localStorage.setItem(BREAKS_KEY, JSON.stringify(breaks));
};

const minutesSince = (iso: string | undefined, now: Date) =>
  iso ? Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000)) : 0;

const openEntryOf = (userId: string) =>
  db.time_clock_entries.where('user_id').equals(userId).filter(e => !e.clock_out && !e._deleted).first();

const round2 = (value: number) => Math.round(value * 100) / 100;

/** YYYY-MM-DD on this computer's clock; toISOString would shift late shifts to the next day */
const localDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const DAY_MINUTES = 8 * 60;

/**
 * A date without a time is a whole local day, so it becomes the first or the last moment of
 * that day here. new Date('YYYY-MM-DD') would read it as UTC midnight and drop early shifts.
 */
const dayStart = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`).toISOString() : value;
const dayEnd = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T23:59:59.999`).toISOString() : value;

export const TimeClockService = {
  /**
   * Overtime of one person: what each local day has above 8 hours, so a split day still counts.
   * A shift belongs to the day it started.
   */
  dailyOvertimeMinutes(shifts: Array<{ clockIn: string; minutes: number }>): number {
    const days = new Map<string, number>();
    for (const shift of shifts) {
      const day = localDay(new Date(shift.clockIn));
      days.set(day, (days.get(day) ?? 0) + shift.minutes);
    }
    return [...days.values()].reduce((total, minutes) => total + Math.max(0, minutes - DAY_MINUTES), 0);
  },

  /**
   * Clock in a user
   */
  async clockIn(userId: string, workspaceId: string, locationId?: string): Promise<TimeClockEntry> {
    // Check and add in one transaction, so two clicks cannot open two shifts
    return db.transaction('rw', db.time_clock_entries, async () => {
      if (await openEntryOf(userId)) {
        throw new Error('User is already clocked in. Please clock out first.');
      }

      const entry: LocalTimeClockEntry = {
        id: crypto.randomUUID(),
        workspace_id: workspaceId,
        user_id: userId,
        location_id: locationId,
        clock_in: new Date().toISOString(),
        break_minutes: 0,
        overtime_hours: 0,
        is_approved: false,
        created_at: new Date().toISOString(),
        _synced: false,
        _dirty: true,
      };

      await db.time_clock_entries.add(entry);
      return entry;
    });
  },

  /** When the running break of an entry started, if there is one */
  runningBreak(entryId: string): string | undefined {
    return readBreaks()[entryId];
  },

  async startBreak(userId: string): Promise<void> {
    const entry = await openEntryOf(userId);
    if (!entry) throw new Error('No open clock entry found. Please clock in first.');
    if (!readBreaks()[entry.id]) writeBreak(entry.id, new Date().toISOString());
  },

  /** Adds the running break to the entry's break minutes */
  async endBreak(userId: string): Promise<void> {
    const entry = await openEntryOf(userId);
    if (!entry) throw new Error('No open clock entry found. Please clock in first.');
    const startedAt = readBreaks()[entry.id];
    if (!startedAt) return;
    await db.time_clock_entries.update(entry.id, {
      break_minutes: entry.break_minutes + minutesSince(startedAt, new Date()),
      _dirty: true,
    });
    writeBreak(entry.id, null);
  },

  /**
   * Clock out a user. `extraBreakMinutes` is added to the breaks already taken;
   * a break that is still running ends now.
   */
  async clockOut(userId: string, extraBreakMinutes: number = 0, notes?: string): Promise<TimeClockEntry> {
    const entry = await openEntryOf(userId);

    if (!entry) {
      throw new Error('No open clock entry found. Please clock in first.');
    }

    const clockOut = new Date();
    const clockIn = new Date(entry.clock_in);
    const breakMinutes = entry.break_minutes + extraBreakMinutes + minutesSince(readBreaks()[entry.id], clockOut);

    // Calculate total hours worked (excluding breaks)
    const totalMinutes = (clockOut.getTime() - clockIn.getTime()) / (1000 * 60) - breakMinutes;
    const totalHours = Math.max(0, totalMinutes / 60);

    const updates: Partial<LocalTimeClockEntry> = {
      clock_out: clockOut.toISOString(),
      break_minutes: breakMinutes,
      total_hours: round2(totalHours),
      // Calculate overtime (hours over 8)
      overtime_hours: round2(Math.max(0, totalHours - 8)),
      notes: notes ?? entry.notes,
      _dirty: true,
    };

    await db.time_clock_entries.update(entry.id, updates);
    writeBreak(entry.id, null);

    return { ...entry, ...updates } as TimeClockEntry;
  },

  /**
   * Get current clock status for a user
   */
  async getClockStatus(userId: string): Promise<{ isClockedIn: boolean; entry?: TimeClockEntry }> {
    const entry = await db.time_clock_entries
      .where('user_id')
      .equals(userId)
      .filter(e => !e.clock_out && !e._deleted)
      .first();

    return {
      isClockedIn: !!entry,
      entry: entry || undefined,
    };
  },

  /**
   * Get time entries for a user within a date range
   */
  async getUserEntries(
    userId: string,
    startDate: string,
    endDate: string
  ): Promise<TimeClockEntry[]> {
    return await db.time_clock_entries
      .where('user_id')
      .equals(userId)
      .filter(e => !e._deleted && e.clock_in >= dayStart(startDate) && e.clock_in <= dayEnd(endDate))
      .toArray();
  },

  /**
   * Get all entries for a workspace within a date range
   */
  async getWorkspaceEntries(
    workspaceId: string,
    startDate: string,
    endDate: string,
    options?: {
      userId?: string;
      locationId?: string;
      isApproved?: boolean;
    }
  ): Promise<TimeClockEntry[]> {
    let entries = await db.time_clock_entries
      .where('workspace_id')
      .equals(workspaceId)
      .filter(e => !e._deleted && e.clock_in >= dayStart(startDate) && e.clock_in <= dayEnd(endDate))
      .toArray();

    if (options?.userId) {
      entries = entries.filter(e => e.user_id === options.userId);
    }
    if (options?.locationId) {
      entries = entries.filter(e => e.location_id === options.locationId);
    }
    if (options?.isApproved !== undefined) {
      entries = entries.filter(e => e.is_approved === options.isApproved);
    }

    // Sort by clock_in descending
    entries.sort((a, b) => new Date(b.clock_in).getTime() - new Date(a.clock_in).getTime());

    return entries;
  },

  /**
   * Approve a time clock entry
   */
  async approveEntry(entryId: string, approvedBy: string): Promise<void> {
    const entry = await db.time_clock_entries.get(entryId);
    if (!entry?.clock_out) throw new Error('ENTRY_OPEN');

    await db.time_clock_entries.update(entryId, {
      is_approved: true,
      approved_by: approvedBy,
      _dirty: true,
    });
  },

  /**
   * Update a time clock entry (for corrections)
   */
  async updateEntry(
    entryId: string,
    updates: {
      clockIn?: string;
      clockOut?: string;
      breakMinutes?: number;
      notes?: string;
    }
  ): Promise<void> {
    const entry = await db.time_clock_entries.get(entryId);
    if (!entry) throw new Error('Entry not found');

    const clockIn = updates.clockIn ? new Date(updates.clockIn) : new Date(entry.clock_in);
    const clockOut = updates.clockOut ? new Date(updates.clockOut) : entry.clock_out ? new Date(entry.clock_out) : null;
    // A running break is not in break_minutes yet; a correction that ends the shift must keep it
    const breakStart = entry.clock_out ? undefined : readBreaks()[entryId];
    const closing = !entry.clock_out && clockOut !== null;
    const breakMinutes = updates.breakMinutes
      ?? entry.break_minutes + (closing && clockOut ? minutesSince(breakStart, clockOut) : 0);

    let totalHours = entry.total_hours;
    // A row that never stored overtime, such as one that came from the server, counts as none
    let overtimeHours = entry.overtime_hours ?? 0;

    if (Number.isNaN(clockIn.getTime()) || (clockOut && !(clockOut > clockIn))) throw new Error('INVALID_TIMES');
    const span = ((clockOut ?? new Date()).getTime() - clockIn.getTime()) / 60_000;
    if (!Number.isFinite(breakMinutes) || breakMinutes < 0 || breakMinutes > span) throw new Error('INVALID_BREAK');

    if (clockOut) {
      const totalMinutes = (clockOut.getTime() - clockIn.getTime()) / (1000 * 60) - breakMinutes;
      totalHours = Math.max(0, totalMinutes / 60);
      overtimeHours = Math.max(0, totalHours - 8);
    }

    await db.time_clock_entries.update(entryId, {
      clock_in: clockIn.toISOString(),
      clock_out: clockOut?.toISOString(),
      break_minutes: breakMinutes,
      total_hours: totalHours === undefined ? undefined : round2(totalHours),
      overtime_hours: Math.round(overtimeHours * 100) / 100,
      notes: updates.notes ?? entry.notes,
      is_approved: false, // Reset approval when modified
      approved_by: undefined,
      _dirty: true,
    });

    if (closing) writeBreak(entryId, null);
    // A typed total already holds the break taken so far, so the running one starts over
    else if (breakStart && updates.breakMinutes !== undefined) writeBreak(entryId, new Date().toISOString());
  },

  /**
   * Calculate total hours for a period
   */
  async calculatePeriodHours(
    userId: string,
    startDate: string,
    endDate: string
  ): Promise<{
    regularHours: number;
    overtimeHours: number;
    totalHours: number;
    entries: number;
  }> {
    const entries = await this.getUserEntries(userId, startDate, endDate);

    // Overtime is what a local day has above 8 hours, so the shifts of a day are added up first
    const days = new Map<string, number>();
    for (const entry of entries) {
      if (!entry.total_hours) continue;
      const day = localDay(new Date(entry.clock_in));
      days.set(day, (days.get(day) ?? 0) + entry.total_hours);
    }

    let regularHours = 0;
    let overtimeHours = 0;

    for (const hours of days.values()) {
      regularHours += Math.min(hours, 8);
      overtimeHours += Math.max(0, hours - 8);
    }

    return {
      regularHours: Math.round(regularHours * 100) / 100,
      overtimeHours: Math.round(overtimeHours * 100) / 100,
      totalHours: Math.round((regularHours + overtimeHours) * 100) / 100,
      entries: entries.length,
    };
  },

  /**
   * Get weekly timesheet
   */
  async getWeeklyTimesheet(
    userId: string,
    weekStartDate: string // Monday of the week
  ): Promise<{
    days: Array<{
      date: string;
      dayName: string;
      entries: TimeClockEntry[];
      totalHours: number;
    }>;
    weeklyTotals: {
      regularHours: number;
      overtimeHours: number;
      totalHours: number;
    };
  }> {
    // A date without a time is a local day; new Date('YYYY-MM-DD') would read it as UTC midnight
    const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(weekStartDate)
      ? new Date(`${weekStartDate}T00:00:00`)
      : new Date(weekStartDate);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 7);

    const entries = await this.getUserEntries(
      userId,
      weekStart.toISOString(),
      weekEnd.toISOString()
    );

    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const days = [];
    let totalRegular = 0;
    let totalOvertime = 0;

    for (let i = 0; i < 7; i++) {
      const date = new Date(weekStart);
      date.setDate(date.getDate() + i);
      const dateStr = localDay(date);

      const dayEntries = entries.filter(e => localDay(new Date(e.clock_in)) === dateStr);
      const dayHours = dayEntries.reduce((sum, e) => sum + (e.total_hours || 0), 0);

      days.push({
        date: dateStr,
        dayName: dayNames[date.getDay()],
        entries: dayEntries,
        totalHours: Math.round(dayHours * 100) / 100,
      });

      // Calculate daily overtime
      if (dayHours > 8) {
        totalRegular += 8;
        totalOvertime += dayHours - 8;
      } else {
        totalRegular += dayHours;
      }
    }

    return {
      days,
      weeklyTotals: {
        regularHours: Math.round(totalRegular * 100) / 100,
        overtimeHours: Math.round(totalOvertime * 100) / 100,
        totalHours: Math.round((totalRegular + totalOvertime) * 100) / 100,
      },
    };
  },
};
