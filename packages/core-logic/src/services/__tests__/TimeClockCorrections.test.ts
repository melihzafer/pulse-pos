import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
});

import { db } from '../../database/dexieDb';
import { TimeClockService } from '../TimeClockService';

const WS = 'default-workspace';
const at = (time: string) => new Date(`2026-03-02T${time}:00`);

/** Clocked in at 08:00, on break since 10:30, now 11:00 */
const onBreak = async () => {
  vi.setSystemTime(at('08:00'));
  const entry = await TimeClockService.clockIn('u1', WS);
  vi.setSystemTime(at('10:30'));
  await TimeClockService.startBreak('u1');
  vi.setSystemTime(at('11:00'));
  return entry.id;
};

beforeEach(async () => {
  await db.delete();
  await db.open();
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => { vi.useRealTimers(); });

describe('correcting a shift with a running break', () => {
  it('keeps the break when the correction ends the shift', async () => {
    const id = await onBreak();
    await TimeClockService.updateEntry(id, { clockOut: at('11:00').toISOString() });
    expect(await db.time_clock_entries.get(id)).toMatchObject({ break_minutes: 30, total_hours: 2.5 });
    expect(TimeClockService.runningBreak(id)).toBeUndefined();
  });

  it('leaves the break running when the shift stays open', async () => {
    const id = await onBreak();
    await TimeClockService.updateEntry(id, { notes: 'note' });
    expect(TimeClockService.runningBreak(id)).toBe(at('10:30').toISOString());
    expect((await db.time_clock_entries.get(id))?.break_minutes).toBe(0);
  });

  it('does not count a typed break twice', async () => {
    const id = await onBreak();
    await TimeClockService.updateEntry(id, { breakMinutes: 45 });
    vi.setSystemTime(at('11:10'));
    expect(await TimeClockService.clockOut('u1')).toMatchObject({ break_minutes: 55 });
  });
});

describe('overtime', () => {
  it('is counted per day, not per shift', () => {
    const shift = (day: number, hour: number, minutes: number) => ({ clockIn: new Date(2026, 2, day, hour).toISOString(), minutes });
    expect(TimeClockService.dailyOvertimeMinutes([shift(2, 6, 300), shift(2, 13, 300), shift(3, 9, 420)])).toBe(120);
  });
});
