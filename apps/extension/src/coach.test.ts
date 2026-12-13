import { describe, expect, it } from 'vitest';
import { mintFromPairsResponse, preTradeTips, resultMessage, type TipInput } from './coach.ts';

const calm: TipInput['context'] = { liq_usd: 50_000, age_s: 86_400, chg_h1_pct: 5, buys_m5: 20, sells_m5: 18 };
const base: TipInput = { side: 'buy', context: calm, impactBps: 50, tradeSol: 0.1, balanceSol: 10 };
const lessons = (i: TipInput) => preTradeTips(i).map((t) => t.lesson);

describe('preTradeTips', () => {
  it('stays quiet for a calm, small trade', () => {
    expect(preTradeTips(base)).toEqual([]);
  });

  it('flags each risky pattern', () => {
    expect(lessons({ ...base, impactBps: 800 })).toEqual(['Reading a token: liquidity']);
    expect(lessons({ ...base, context: { ...calm, liq_usd: 4_000 } })).toEqual(['Reading a token: liquidity']);
    expect(lessons({ ...base, context: { ...calm, age_s: 90 } })).toEqual(['Scams and rugs']);
    expect(lessons({ ...base, context: { ...calm, chg_h1_pct: 340 } })).toEqual(['Entries and exits']);
    expect(lessons({ ...base, tradeSol: 4 })).toEqual(['Risk and sizing']);
    expect(lessons({ ...base, context: { ...calm, buys_m5: 5, sells_m5: 30 } })).toEqual(['Reading a token: order flow']);
  });

  it('only warns about impact on sells', () => {
    const risky = { ...calm, liq_usd: 1_000, age_s: 10, chg_h1_pct: 900 };
    expect(lessons({ ...base, side: 'sell', context: risky, impactBps: 900, tradeSol: 9 })).toEqual(['Reading a token: liquidity']);
  });

  it('handles missing context and a missing balance', () => {
    const empty = { liq_usd: null, age_s: null, chg_h1_pct: null, buys_m5: null, sells_m5: null };
    expect(preTradeTips({ ...base, context: empty, balanceSol: null, tradeSol: 100 })).toEqual([]);
  });
});

describe('resultMessage', () => {
  const t = { side: 'buy' as const, qty_atoms: 1_234_567_890, cash_lamports: -1_000_105_000, impact_bps: 190, slippage_bps: 12, latency_ms: 950 };

  it('describes a fill with size, cost, impact, slippage and latency', () => {
    const m = resultMessage({ ...t, status: 'filled' }, 'TRENCH', 6);
    expect(m.ok).toBe(true);
    expect(m.text).toBe('Bought 1,234.57 TRENCH for 1.0001 SOL incl. fees. Impact 1.9%, slippage 0.1%, filled after 950 ms.');
  });

  it('explains failures in plain English', () => {
    expect(resultMessage({ ...t, status: 'failed_slippage', cash_lamports: -105_000 }, 'X', 6).text).toMatch(/slippage limit.*0\.0001 SOL/);
    expect(resultMessage({ ...t, status: 'failed_honeypot', side: 'sell', cash_lamports: -105_000 }, 'X', 6).text).toMatch(/honeypot/);
    expect(resultMessage({ ...t, status: 'failed_honeypot' }, 'X', 6).text).toMatch(/Ranked/);
    expect(resultMessage({ ...t, status: 'failed_insufficient', side: 'sell' }, 'X', 6).text).toMatch(/Not enough X/);
    expect(resultMessage({ ...t, status: 'something_new' }, 'X', 6).ok).toBe(false);
  });
});

describe('mintFromPairsResponse', () => {
  const MINT = 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump';
  const PAIR = '8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj';

  it('resolves a pair address to its base token', () => {
    expect(mintFromPairsResponse({ pairs: [{ pairAddress: PAIR, baseToken: { address: MINT } }] }, PAIR)).toBe(MINT);
    expect(mintFromPairsResponse({ pair: { pairAddress: PAIR, baseToken: { address: MINT } } }, PAIR)).toBe(MINT);
  });

  it('returns null when DexScreener knows no pair or sends garbage', () => {
    expect(mintFromPairsResponse({ pairs: null }, PAIR)).toBeNull();
    expect(mintFromPairsResponse(null, PAIR)).toBeNull();
    expect(mintFromPairsResponse({ pairs: [{ baseToken: { address: '<script>' } }] }, PAIR)).toBeNull();
  });
});
