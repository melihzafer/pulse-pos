import i18n from '../i18n';
import { formatMoney } from '@pulse/core-logic';

type DateInput = string | number | Date | null | undefined;
const LOCALES: Record<string, string> = { en: 'en-GB', tr: 'tr-TR', bg: 'bg-BG' };

/** The locale for dates and plain numbers, from the app language (not from Windows) */
export const locale = () => LOCALES[i18n.language?.slice(0, 2)] ?? 'en-GB';

const format = (value: DateInput, options: Intl.DateTimeFormatOptions) => {
  if (value === null || value === undefined || value === '') return '–';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '–' : new Intl.DateTimeFormat(locale(), options).format(date);
};

/** 22 Dec 2026 */
export const formatDate = (value: DateInput) => format(value, { day: 'numeric', month: 'short', year: 'numeric' });
/** 22 Dec 2026, 14:05 */
export const formatDateTime = (value: DateInput) => format(value, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
/** 14:05 */
export const formatTime = (value: DateInput) => format(value, { hour: '2-digit', minute: '2-digit', hour12: false });
/** Money always shows as 1.226,85 €, so plain numbers must not use 1,226 in English */
const numberLocale = () => (locale() === 'en-GB' ? 'de-DE' : locale());

export const formatNumber = (value: number, digits = 0) => new Intl.NumberFormat(numberLocale(), { maximumFractionDigits: digits }).format(value);
export const formatPercent = (value: number, digits = 1) => {
  const number = formatNumber(value, digits);
  return locale() === 'tr-TR' ? `%${number}` : `${number}%`;
};
/** Amounts are stored in the main currency (EUR) */
export const money = (value: number | null | undefined) => formatMoney(value ?? 0);

/** An amount as it goes into an input field: 2,50 */
export const amountText = (value: number) => value.toFixed(2).replace('.', ',');

/**
 * Reads a typed amount in either decimal style (2.50, 2,50, .5, 5.) or with
 * thousands separators (1.234,56, 1,234.56, 1.234.567), ignoring whitespace.
 * Returns NaN for empty input, signs, letters, scientific notation, malformed grouping
 * or a lone separator before exactly three digits.
 * The result is rounded to 2 decimals.
 */
export const parseAmount = (text: string): number => {
  const clean = text.replace(/\s/g, '');
  if (!clean || !/[0-9]/.test(clean) || /[^0-9.,]/.test(clean)) return NaN;

  const hasGrouping = (part: string, separator: string): boolean => {
    const groups = part.split(separator);
    return /^\d{1,3}$/.test(groups[0]) && groups.slice(1).every((group) => /^\d{3}$/.test(group));
  };

  const hasDot = clean.includes('.');
  const hasComma = clean.includes(',');
  let cleanValue: string;

  if (hasDot && hasComma) {
    const decimalSeparator = clean.lastIndexOf('.') > clean.lastIndexOf(',') ? '.' : ',';
    const thousandsSeparator = decimalSeparator === '.' ? ',' : '.';
    const decimalParts = clean.split(decimalSeparator);
    if (decimalParts.length !== 2) return NaN;
    const [integer, fraction] = decimalParts;
    if (!/^\d*$/.test(fraction) || !integer) return NaN;
    const validInteger = integer.includes(thousandsSeparator)
      ? hasGrouping(integer, thousandsSeparator)
      : /^\d+$/.test(integer);
    if (!validInteger) return NaN;
    cleanValue = `${integer.split(thousandsSeparator).join('')}.${fraction || '0'}`;
  } else {
    const separator = hasDot ? '.' : ',';
    const occurrences = clean.split(separator).length - 1;
    if (occurrences > 1) {
      if (!hasGrouping(clean, separator)) return NaN;
      cleanValue = clean.split(separator).join('');
    } else if (occurrences === 1) {
      const [integer, fraction] = clean.split(separator);
      const isGroupedThousands = /^\d{1,3}$/.test(integer) && /^\d{3}$/.test(fraction) && integer !== '0';
      // "1.250" can mean 1,25 or 1250: refuse it rather than guess
      if (isGroupedThousands) return NaN;
      cleanValue = `${integer || '0'}.${fraction || '0'}`;
    } else {
      cleanValue = clean;
    }
  }

  return Math.round(Number(cleanValue) * 100) / 100;
};
/** Today or any date as YYYY-MM-DD in local time, for date inputs. toISOString shifts the day near midnight. */
export const toDateInput = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
