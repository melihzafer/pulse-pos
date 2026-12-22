import { describe, it, expect } from 'vitest';
import { parseAmount } from './format';

describe('parseAmount', () => {
  it('rejects empty, signed, alphabetic and scientific input', () => {
    expect(parseAmount('')).toBeNaN();
    expect(parseAmount('   ')).toBeNaN();
    expect(parseAmount('-5')).toBeNaN();
    expect(parseAmount('+5')).toBeNaN();
    expect(parseAmount('1e9')).toBeNaN();
    expect(parseAmount('abc')).toBeNaN();
    expect(parseAmount('12a')).toBeNaN();
    expect(parseAmount('.')).toBeNaN();
    expect(parseAmount(',')).toBeNaN();
  });

  it('accepts both decimal styles and leading/trailing decimals', () => {
    expect(parseAmount('2.50')).toBe(2.5);
    expect(parseAmount('2,50')).toBe(2.5);
    expect(parseAmount('.5')).toBe(0.5);
    expect(parseAmount(',5')).toBe(0.5);
    expect(parseAmount('5.')).toBe(5);
    expect(parseAmount('5,')).toBe(5);
    expect(parseAmount('0.500')).toBe(0.5);
    expect(parseAmount('1234.56')).toBe(1234.56);
    expect(parseAmount('1234,56')).toBe(1234.56);
  });

  it('accepts thousands separators in both styles without misreading decimals', () => {
    expect(parseAmount('1.234,56')).toBe(1234.56);
    expect(parseAmount('1,234.56')).toBe(1234.56);
    expect(parseAmount('1.234.567,89')).toBe(1234567.89);
    expect(parseAmount('1,234,567.89')).toBe(1234567.89);
    for (const unclear of ['1.234', '1,234', '1.250', '12,345']) expect(parseAmount(unclear)).toBeNaN();
    expect(parseAmount('2.50')).not.toBe(250);
    expect(parseAmount('2,50')).not.toBe(250);
    expect(parseAmount('1234,567')).toBe(1234.57);
  });

  it('rejects malformed groupings', () => {
    expect(parseAmount('1.23,45')).toBeNaN();
    expect(parseAmount('1,23.45')).toBeNaN();
    expect(parseAmount('12.34.56')).toBeNaN();
    expect(parseAmount('1.234,56,78')).toBeNaN();
    expect(parseAmount('1.234.5,67')).toBeNaN();
    expect(parseAmount('1..2')).toBeNaN();
    expect(parseAmount('1,,2')).toBeNaN();
    expect(parseAmount('.234.')).toBeNaN();
  });

  it('ignores whitespace and rounds to two decimals', () => {
    expect(parseAmount('1 234,56')).toBe(1234.56);
    expect(parseAmount(' 1 234.56 ')).toBe(1234.56);
    expect(parseAmount('1 234 567,89')).toBe(1234567.89);
    expect(parseAmount('1,234.567')).toBe(1234.57);
    expect(parseAmount('1.234,567')).toBe(1234.57);
  });
});
