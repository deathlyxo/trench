import { describe, expect, it } from 'vitest';
import { checkpoints, price, type Coin } from './market';

describe('price', () => {
  it('formats big, small and tiny prices', () => {
    expect(price(62.71)).toBe('$62.71');
    expect(price(0.0123)).toBe('$0.0123');
    expect(price(0.000123)).toBe('$0.000123');
    expect(price(0.00000123)).toBe('$0.0₅123');
  });
});

describe('checkpoints', () => {
  it('rebuilds past prices from % changes', () => {
    const c = { priceUsd: 2, chg: { h24: 100, h6: 0, h1: null, m5: -50 } } as Coin;
    expect(checkpoints(c)).toEqual([1, 2, 4, 2]);
  });
});
