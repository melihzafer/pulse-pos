import { create } from 'zustand';
import { differenceInCalendarDays, endOfDay, parseISO, startOfDay, startOfMonth, startOfWeek, startOfYear, subDays } from 'date-fns';
import { toDateInput } from '../../lib/format';

export type PeriodKey = 'today' | 'yesterday' | '7d' | '30d' | 'week' | 'month' | 'year' | 'custom';
export interface Period {
  key: PeriodKey;
  /** YYYY-MM-DD, used when key is custom */
  fromDate: string;
  toDate: string;
}
export interface Range { from: Date; to: Date }

const EARLIEST = '2000-01-01';

/** Whole days in local time. Running periods end today, so charts show no empty future days. */
export function resolvePeriod({ key, fromDate, toDate }: Period, now = new Date()): Range {
  const to = endOfDay(now);
  switch (key) {
    case 'today': return { from: startOfDay(now), to };
    case 'yesterday': return { from: startOfDay(subDays(now, 1)), to: endOfDay(subDays(now, 1)) };
    case '7d': return { from: startOfDay(subDays(now, 6)), to };
    case '30d': return { from: startOfDay(subDays(now, 29)), to };
    case 'week': return { from: startOfWeek(now, { weekStartsOn: 1 }), to };
    case 'month': return { from: startOfMonth(now), to };
    case 'year': return { from: startOfYear(now), to };
    case 'custom': {
      // A year that is still being typed reads as year 2 or 20 and would mean millions of days
      const [a, b] = [fromDate, toDate].map((d) => (d < EARLIEST ? EARLIEST : d)).sort();
      return { from: startOfDay(parseISO(a)), to: endOfDay(parseISO(b)) };
    }
  }
}

export const dayCount = ({ from, to }: Range) => differenceInCalendarDays(to, from) + 1;

/**
 * The same number of days right before. While the period is still running, the earlier one
 * stops at the same time of day, so half a day is not compared with a whole one.
 */
export function previousRange(range: Range, now = new Date()): Range {
  const days = dayCount(range);
  return { from: subDays(range.from, days), to: subDays(range.to > now ? now : range.to, days) };
}

export type PeriodScreen = 'sales' | 'analytics' | 'commissions';

const start = (key: PeriodKey): Period => ({ key, fromDate: toDateInput(), toDate: toDateInput() });

/** Each screen keeps its own period while the app runs */
export const usePeriods = create<Record<PeriodScreen, Period> & { setPeriod: (screen: PeriodScreen, period: Period) => void }>((set) => ({
  sales: start('today'),
  analytics: start('today'),
  commissions: start('month'),
  setPeriod: (screen, period) => set({ [screen]: period }),
}));
