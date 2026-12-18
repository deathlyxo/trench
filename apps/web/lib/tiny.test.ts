import { describe, expect, it } from 'vitest';
import { tinyDigits } from '../components/Money';

describe('tinyDigits', () => {
  it('never needs more than four characters', () => {
    const cases: [number, string][] = [[28.35, '28'], [167, '167'], [2.83, '2.8'], [0.3, '0.3'], [0.05, '.05'], [0.0042, '.004'], [1234, '1.2K'], [9.96, '10'], [999_900, '1M'], [45_600, '46K'], [3.2e9, '3.2B'], [0.0001, '~0'], [0, '0']];
    for (const [n, out] of cases) expect(tinyDigits(n)).toBe(out);
    for (let n = 1e-6; n < 1e15; n *= 1.37) expect(tinyDigits(n).length).toBeLessThanOrEqual(4);
  });
});
