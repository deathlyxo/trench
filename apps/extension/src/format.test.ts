import { describe, expect, it } from 'vitest';
import { age, amount, parseMcap, pct, price, short, usd, usdSigned } from './format.ts';

describe('format', () => {
  it('prices tiny memecoins with subscript zeros', () => {
    expect(price(0.000004123)).toBe('$0.0₅4123');
    expect(price(0.0012)).toBe('$0.0012');
    expect(price(0.00099999)).toBe('$0.001');
    expect(price(0.0000001)).toBe('$0.0₆1');
    expect(price(1.5)).toBe('$1.5');
    expect(price(0)).toBe('–');
  });
  it('formats money, amounts, percentages and ages', () => {
    expect(usd(1_234_567)).toBe('$1.2M');
    expect(usdSigned(-12.345)).toBe('-$12.35');
    expect(amount(0.00012345)).toBe('0.000123');
    expect(amount(12.3456)).toBe('12.346');
    expect(pct(12.34)).toBe('+12.3%');
    expect(pct(null)).toBe('–');
    expect(age(45)).toBe('45s');
    expect(age(7200)).toBe('2h');
    expect(short('So11111111111111111111111111111111111111112')).toBe('So11…1112');
  });
});

describe('parseMcap', () => {
  it('reads market caps as typed, with K / M / B', () => {
    expect(['73000', '73K', '73k', '73.5K', '1.2M', '$2b', '1,250,000', ' 80 K '].map(parseMcap)).toEqual([73000, 73000, 73000, 73500, 1_200_000, 2e9, 1_250_000, 80000]);
  });
  it('is null for anything else', () => {
    expect(['', 'K', '73X', '0', '-5K', 'abc', '1.2.3M'].map(parseMcap)).toEqual([null, null, null, null, null, null, null]);
  });
});
