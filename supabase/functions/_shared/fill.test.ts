import { describe, expect, it } from 'vitest';
import {
  BASE_FEE_LAMPORTS,
  SPEEDS,
  exitValueLamports,
  latencyMs,
  simulateFill,
  swapOut,
  type Pool,
} from './fill.ts';

// ~$20k-liquidity pump token: 50 SOL vs 300M tokens (6 decimals)
const pool: Pool = { solReserve: 50, tokenReserve: 300_000_000, decimals: 6 };
const SOL = 1_000_000_000n;
const network = (s: keyof typeof SPEEDS) => BASE_FEE_LAMPORTS + SPEEDS[s].priorityLamports;

describe('swapOut', () => {
  it('matches constant product with no position', () => {
    const out = swapOut(pool, 'buy', 1, 0);
    expect(out).toBeCloseTo(300_000_000 - (50 * 300_000_000) / 51, 3);
  });

  it('splitting a buy does not reduce price impact (own-impact pricing)', () => {
    const once = swapOut(pool, 'buy', 2, 0);
    const first = swapOut(pool, 'buy', 1, 0);
    const second = swapOut(pool, 'buy', 1, first);
    expect(first + second).toBeCloseTo(once, 3);
  });

  it('buying then selling pays impact both ways, so you get back less than you put in', () => {
    const tokens = swapOut(pool, 'buy', 3, 0);
    const back = swapOut(pool, 'sell', tokens, tokens);
    expect(back).toBeLessThan(3);
    expect(back).toBeGreaterThan(2.6);
  });

  it('splitting a sell returns exactly the same as selling at once', () => {
    const held = 20_000_000;
    const once = swapOut(pool, 'sell', held, held);
    let rest = held;
    let total = 0;
    for (const q of [5_000_000, 7_000_000, 8_000_000]) {
      total += swapOut(pool, 'sell', q, rest);
      rest -= q;
    }
    expect(total).toBeCloseTo(once, 9);
  });

  it('returns 0 for empty pools and non-positive input', () => {
    expect(swapOut({ ...pool, solReserve: 0 }, 'buy', 1, 0)).toBe(0);
    expect(swapOut(pool, 'buy', 0, 0)).toBe(0);
    expect(swapOut(pool, 'buy', 1, pool.tokenReserve)).toBe(0); // position already equals the whole pool
  });
});

describe('simulateFill', () => {
  const buy = { side: 'buy' as const, amount: SOL, positionAtoms: 0n, speed: 'normal' as const, maxSlippageBps: 1500 };

  it('buy: spends amount + network fees, takes 1% platform fee, gets tokens', () => {
    const r = simulateFill(pool, pool, buy);
    expect(r.status).toBe('filled');
    expect(r.cashDelta).toBe(-(SOL + network('normal')));
    expect(r.feeLamports).toBe(SOL / 100n);
    expect(r.qtyDelta).toBeGreaterThan(0n);
    expect(r.impactBps).toBeGreaterThan(150); // 0.99 SOL into a 50 SOL pool ≈ 1.9% impact
    expect(r.slippageBps).toBe(0);
  });

  it('round trip loses money to fees (no free money)', () => {
    const b = simulateFill(pool, pool, buy);
    const s = simulateFill(pool, pool, { ...buy, side: 'sell', amount: b.qtyDelta, positionAtoms: b.qtyDelta });
    expect(s.status).toBe('filled');
    expect(b.cashDelta + s.cashDelta).toBeLessThan(-(SOL / 50n)); // lost > 2% (fees both ways)
    expect(s.qtyDelta).toBe(-b.qtyDelta);
  });

  it('fails slippage when price runs during latency, but still pays network fees', () => {
    const pumped: Pool = { ...pool, solReserve: 60, tokenReserve: 250_000_000 }; // price up ~44%
    const r = simulateFill(pool, pumped, { ...buy, maxSlippageBps: 1000, speed: 'turbo' });
    expect(r.status).toBe('failed_slippage');
    expect(r.cashDelta).toBe(-network('turbo'));
    expect(r.qtyDelta).toBe(0n);
    expect(r.slippageBps).toBeGreaterThan(1000);
  });

  it('fills a pump within a wide slippage limit, at the worse live price', () => {
    const pumped: Pool = { ...pool, solReserve: 55, tokenReserve: 272_727_273 };
    const r = simulateFill(pool, pumped, { ...buy, maxSlippageBps: 3000 });
    expect(r.status).toBe('filled');
    expect(r.slippageBps).toBeGreaterThan(0);
  });

  it('refuses positions above 10% of the pool, at no cost', () => {
    const r = simulateFill(pool, pool, { ...buy, amount: 6n * SOL });
    expect(r.status).toBe('failed_pool_cap');
    expect(r.cashDelta).toBe(0n);
  });

  it('counts the existing position toward the pool cap', () => {
    const held = 28_000_000n * 1_000_000n; // 28M tokens already held (9.3% of pool)
    const r = simulateFill(pool, pool, { ...buy, amount: SOL, positionAtoms: held });
    expect(r.status).toBe('failed_pool_cap');
  });

  it('fails with no liquidity (rugged pool)', () => {
    const rugged: Pool = { ...pool, solReserve: 0 };
    expect(simulateFill(pool, rugged, buy).status).toBe('failed_no_liquidity');
    expect(simulateFill(pool, rugged, buy).cashDelta).toBe(0n);
  });

  it('sell: credits proceeds minus 1% and network fees', () => {
    const held = 10_000_000n * 1_000_000n;
    const r = simulateFill(pool, pool, { ...buy, side: 'sell', amount: held, positionAtoms: held });
    const gross = exitValueLamports(pool, held);
    expect(r.cashDelta).toBe(gross - gross / 100n - network('normal'));
  });
});

describe('exitValueLamports', () => {
  it('is below mark value because selling has price impact', () => {
    const held = 30_000_000n * 1_000_000n; // 10% of pool
    const mark = (30_000_000 * pool.solReserve) / pool.tokenReserve; // 5 SOL at spot
    const exit = Number(exitValueLamports(pool, held)) / 1e9;
    expect(exit).toBeLessThan(mark);
    expect(exit).toBeGreaterThan(mark * 0.85);
  });
});

describe('latencyMs', () => {
  it('stays within the speed band', () => {
    expect(latencyMs('normal', () => 0)).toBe(800);
    expect(latencyMs('normal', () => 1)).toBe(1500);
    expect(latencyMs('turbo', () => 0.5)).toBe(175);
  });
});
