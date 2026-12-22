import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
});

import { db, LocalTimeClockEntry } from '../../database/dexieDb';
import { TimeClockService } from '../TimeClockService';

const WS = 'default-workspace';
const USER = 'u1';
const FROM = '2026-03-01T00:00:00.000Z';
const TO = '2026-03-10T00:00:00.000Z';

const row = (over: Partial<LocalTimeClockEntry> = {}): LocalTimeClockEntry => ({
  id: crypto.randomUUID(),
  workspace_id: WS,
  user_id: USER,
  clock_in: new Date(2026, 2, 2, 8).toISOString(),
  break_minutes: 0,
  overtime_hours: 0,
  is_approved: false,
  created_at: new Date(2026, 2, 2, 8).toISOString(),
  _synced: false,
  _dirty: true,
  ...over,
});

/**
 * A finished shift, exactly as clockOut stores it: hours from `from` to `to` on a local
 * day, and the overtime of that single shift.
 */
const shift = (day: number, from: number, to: number, over: Partial<LocalTimeClockEntry> = {}) => {
  const totalHours = to - from;
  return row({
    clock_in: new Date(2026, 2, day, from).toISOString(),
    clock_out: new Date(2026, 2, day, to).toISOString(),
    total_hours: totalHours,
    overtime_hours: Math.max(0, totalHours - 8),
    ...over,
  });
};

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('deleted shifts', () => {
  it('does not report a deleted open shift as clocked in', async () => {
    await db.time_clock_entries.add(row({ _deleted: true }));
    expect((await TimeClockService.getClockStatus(USER)).isClockedIn).toBe(false);
  });

  it('still reports a live open shift', async () => {
    await db.time_clock_entries.add(row());
    expect((await TimeClockService.getClockStatus(USER)).isClockedIn).toBe(true);
  });

  it('leaves deleted shifts out of the entries of a user', async () => {
    await db.time_clock_entries.bulkAdd([row({ id: 'live' }), row({ id: 'gone', _deleted: true })]);
    const entries = await TimeClockService.getUserEntries(USER, FROM, TO);
    expect(entries.map(e => e.id).sort()).toEqual(['live']);
  });

  it('leaves deleted shifts out of the entries of a workspace', async () => {
    await db.time_clock_entries.bulkAdd([
      row({ id: 'live', clock_in: new Date(2026, 2, 2, 8).toISOString() }),
      row({ id: 'gone', clock_in: new Date(2026, 2, 3, 8).toISOString(), _deleted: true }),
    ]);
    const entries = await TimeClockService.getWorkspaceEntries(WS, FROM, TO);
    expect(entries.map(e => e.id).sort()).toEqual(['live']);
  });
});

describe('hours of a period', () => {
  it('counts a day split in two shifts as one day of overtime', async () => {
    await db.time_clock_entries.bulkAdd([shift(2, 6, 11), shift(2, 13, 18)]);
    expect(await TimeClockService.calculatePeriodHours(USER, FROM, TO)).toEqual({
      regularHours: 8,
      overtimeHours: 2,
      totalHours: 10,
      entries: 2,
    });
  });

  it('counts a long day by the day, not by the shift', async () => {
    await db.time_clock_entries.bulkAdd([shift(2, 6, 16), shift(2, 18, 22)]);
    expect(await TimeClockService.calculatePeriodHours(USER, FROM, TO)).toEqual({
      regularHours: 8,
      overtimeHours: 6,
      totalHours: 14,
      entries: 2,
    });
  });

  it('keeps two short days apart', async () => {
    await db.time_clock_entries.bulkAdd([shift(2, 6, 11), shift(3, 6, 11)]);
    expect(await TimeClockService.calculatePeriodHours(USER, FROM, TO)).toEqual({
      regularHours: 10,
      overtimeHours: 0,
      totalHours: 10,
      entries: 2,
    });
  });

  it('counts a single long shift as one day of overtime', async () => {
    await db.time_clock_entries.bulkAdd([shift(2, 6, 16)]);
    expect(await TimeClockService.calculatePeriodHours(USER, FROM, TO)).toEqual({
      regularHours: 8,
      overtimeHours: 2,
      totalHours: 10,
      entries: 1,
    });
  });
});

describe('correcting an open shift', () => {
  it('writes no NaN overtime and no total for a row that never had them', async () => {
    const id = crypto.randomUUID();
    await db.time_clock_entries.add({
      id,
      workspace_id: WS,
      user_id: USER,
      clock_in: new Date(2026, 2, 2, 8).toISOString(),
      break_minutes: 0,
      is_approved: false,
      created_at: new Date(2026, 2, 2, 8).toISOString(),
      _synced: false,
      _dirty: true,
    } as LocalTimeClockEntry);

    await TimeClockService.updateEntry(id, { notes: 'x' });

    const stored = await db.time_clock_entries.get(id);
    expect(Number.isNaN(stored?.overtime_hours)).toBe(false);
    expect(stored?.total_hours).toBeUndefined();
    expect(stored?.clock_out).toBeUndefined();
    expect(stored?.notes).toBe('x');
  });

  it('keeps the hours of a closed shift that is only annotated', async () => {
    const id = crypto.randomUUID();
    await db.time_clock_entries.add(shift(2, 6, 11, { id }));
    await TimeClockService.updateEntry(id, { notes: 'x' });
    expect(await db.time_clock_entries.get(id)).toMatchObject({ total_hours: 5, overtime_hours: 0, notes: 'x' });
  });

  it('refuses a break that is not a number', async () => {
    const id = crypto.randomUUID();
    await db.time_clock_entries.add(row({ id }));

    await expect(TimeClockService.updateEntry(id, { breakMinutes: Number.NaN })).rejects.toThrow('INVALID_BREAK');
    expect((await db.time_clock_entries.get(id))?.break_minutes).toBe(0);
  });
});

describe('weekly timesheet', () => {
  it('keeps a shift that starts before the first midnight of the week', async () => {
    const monday = '2026-03-02';
    await db.time_clock_entries.add(row({
      clock_in: new Date(2026, 2, 2, 0, 30).toISOString(),
      clock_out: new Date(2026, 2, 2, 2, 30).toISOString(),
      total_hours: 2,
    }));

    const sheet = await TimeClockService.getWeeklyTimesheet(USER, monday);

    expect(sheet.days[0]?.date).toBe(monday);
    expect(sheet.days[0]?.entries).toHaveLength(1);
    expect(sheet.days[0]?.totalHours).toBe(2);
    expect(sheet.weeklyTotals).toEqual({ regularHours: 2, overtimeHours: 0, totalHours: 2 });
  });
});

describe('a range of whole days', () => {
  it('includes a shift of that local day', async () => {
    await db.time_clock_entries.add(row({
      id: 'day',
      clock_in: new Date(2026, 2, 2, 10).toISOString(),
      clock_out: new Date(2026, 2, 2, 12).toISOString(),
      total_hours: 2,
    }));

    expect((await TimeClockService.getUserEntries(USER, '2026-03-02', '2026-03-02')).map(e => e.id)).toEqual(['day']);
    expect((await TimeClockService.getWorkspaceEntries(WS, '2026-03-02', '2026-03-02')).map(e => e.id)).toEqual(['day']);
  });

  it('leaves the shifts of other days out', async () => {
    await db.time_clock_entries.add(row({
      id: 'day',
      clock_in: new Date(2026, 2, 2, 10).toISOString(),
      clock_out: new Date(2026, 2, 2, 12).toISOString(),
      total_hours: 2,
    }));

    expect(await TimeClockService.getUserEntries(USER, '2026-03-03', '2026-03-03')).toEqual([]);
    expect(await TimeClockService.getWorkspaceEntries(WS, '2026-03-03', '2026-03-03')).toEqual([]);
  });

  it('keeps taking times of day', async () => {
    await db.time_clock_entries.add(row({
      id: 'day',
      clock_in: new Date(2026, 2, 2, 10).toISOString(),
      clock_out: new Date(2026, 2, 2, 12).toISOString(),
      total_hours: 2,
    }));

    const from = new Date(2026, 2, 2, 11).toISOString();
    expect(await TimeClockService.getUserEntries(USER, from, TO)).toEqual([]);
  });
});
