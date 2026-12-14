import { describe, expect, it } from 'vitest';
import { age, amount, pct, price, short, usd, usdSigned } from './format.ts';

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
