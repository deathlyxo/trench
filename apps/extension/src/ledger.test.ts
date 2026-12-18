import { describe, expect, it } from 'vitest';
import { CHAINS } from './chains.ts';
import { applyTrade, avgPrices, emptyState, filledMcap, initialsPct, rounds, triggerProblem, exitValue, migrate, orderHit, posKey, precheck, quote, repairMcap, repairTrade, simulateFill, summary, triggerMcap, type Order, type Trade } from './ledger.ts';

const POOL = { solReserve: 100, tokenReserve: 1_000_000, decimals: 0 };
const TOKEN = { chain: 'bsc' as const, address: '0xabc', symbol: 'MEME', name: 'Meme', image: '' };

function trade(over: Partial<Trade>): Trade {
  return {
    ...TOKEN, id: 'ext-1', ts: 1, side: 'buy', status: 'filled', via: 'market', speed: 'fast', amount: 1,
    qtyDelta: 0, cashDelta: 0, platformFee: 0, networkFee: 0, impactBps: 0, slippageBps: 0, latencyMs: 0,
    priceUsd: 1, nativeUsd: 500, mcapUsd: 1e6, synced: false, ...over,
  };
}

describe('simulateFill', () => {
  const fee = CHAINS.bsc.baseFee + CHAINS.bsc.priority.fast;

  it('charges a coin\'s own tax on what goes in, buys and sells alike (flap.sh: 10% seen)', () => {
    const req = { chain: 'bsc' as const, speed: 'fast' as const, maxSlippageBps: 10_000, position: 0 };
    const taxed = { ...POOL, taxBps: 1000 };
    const buy = simulateFill(POOL, POOL, { ...req, side: 'buy', amount: 0.1 });
    const buyTaxed = simulateFill(taxed, taxed, { ...req, side: 'buy', amount: 0.1 });
    expect(buyTaxed.qtyDelta / buy.qtyDelta).toBeCloseTo(0.9, 3); // tiny trade: ~10% fewer tokens
    const sell = simulateFill(POOL, POOL, { ...req, side: 'sell', amount: 1000, position: 1000 });
    const sellTaxed = simulateFill(taxed, taxed, { ...req, side: 'sell', amount: 1000, position: 1000 });
    expect((sellTaxed.cashDelta + sellTaxed.networkFee) / (sell.cashDelta + sell.networkFee)).toBeCloseTo(0.9, 6);
  });

  it('buys at constant-product price with 1% fee and the chain network fee', () => {
    const r = simulateFill(POOL, POOL, { chain: 'bsc', side: 'buy', amount: 1, speed: 'fast', maxSlippageBps: 1500, position: 0 });
    expect(r.status).toBe('filled');
    expect(r.platformFee).toBeCloseTo(0.01);
    expect(r.cashDelta).toBeCloseTo(-(1 + fee));
    // 0.99 in against 100/1M: out = 1M - 100M/100.99
    expect(r.qtyDelta).toBeCloseTo(1_000_000 - 100_000_000 / 100.99, 3);
    expect(r.impactBps).toBeGreaterThan(90); // ~0.98%
  });

  it('fails on slippage when the pool moves against the order, still charging network fee', () => {
    const moved = { ...POOL, solReserve: 130, tokenReserve: 769_230 }; // price up ~70%
    const r = simulateFill(POOL, moved, { chain: 'bsc', side: 'buy', amount: 1, speed: 'fast', maxSlippageBps: 1500, position: 0 });
    expect(r.status).toBe('failed_slippage');
    expect(r.qtyDelta).toBe(0);
    expect(r.cashDelta).toBeCloseTo(-fee);
  });

  it('refuses buys over the 10% pool cap without charging', () => {
    const r = simulateFill(POOL, POOL, { chain: 'bsc', side: 'buy', amount: 20, speed: 'fast', maxSlippageBps: 10_000, position: 0 });
    expect(r.status).toBe('failed_pool_cap');
    expect(r.cashDelta).toBe(0);
  });

  it('split sells return the same as one sell (no gaming impact)', () => {
    const whole = quote(POOL, 'solana', 'sell', 50_000, 50_000, 'normal').cashDelta;
    const a = quote(POOL, 'solana', 'sell', 25_000, 50_000, 'normal').cashDelta;
    const b = quote(POOL, 'solana', 'sell', 25_000, 25_000, 'normal').cashDelta;
    const network = CHAINS.solana.baseFee + CHAINS.solana.priority.normal;
    // the split pays one extra network fee, nothing else
    expect(a + b).toBeCloseTo(whole - network, 9);
  });

  it('returns no fill without liquidity', () => {
    expect(simulateFill({ ...POOL, solReserve: 0 }, POOL, { chain: 'solana', side: 'buy', amount: 1, speed: 'fast', maxSlippageBps: 100, position: 0 }).status).toBe('failed_no_liquidity');
  });
});

describe('applyTrade', () => {
  it('tracks average cost, realised P&L and closes the position on a full sell', () => {
    const s = emptyState(0);
    const start = s.balances.bsc;
    applyTrade(s, trade({ side: 'buy', qtyDelta: 1000, cashDelta: -1 }));
    applyTrade(s, trade({ side: 'buy', qtyDelta: 1000, cashDelta: -0.5 }));
    const p = s.positions[posKey('bsc', '0xabc')];
    expect(p.qty).toBe(2000);
    expect(p.cost).toBeCloseTo(1.5);

    const half = trade({ side: 'sell', qtyDelta: -1000, cashDelta: 1 });
    applyTrade(s, half);
    expect(half.pnl).toBeCloseTo(0.25); // 1 back for half of a 1.5 basis
    expect(p.cost).toBeCloseTo(0.75);

    s.orders.push({ ...TOKEN, id: 'o', createdAt: 0, kind: 'tp', side: 'sell', targetMcap: 1, dir: 'above', pct: 100, status: 'open' });
    const rest = trade({ side: 'sell', qtyDelta: -1000, cashDelta: 0.5 });
    applyTrade(s, rest);
    expect(rest.pnl).toBeCloseTo(-0.25); // 0.5 back for the remaining 0.75 basis
    expect(p.qty).toBe(0);
    expect(p.realised).toBeCloseTo(0); // 1.5 in, 1.5 out
    expect(p.closedAt).toBeDefined();
    expect(s.orders[0].status).toBe('cancelled'); // leftover TP/SL go with the position
    expect(s.balances.bsc).toBeCloseTo(start - 1.5 + 1.5);
    expect(s.trades).toHaveLength(4);
  });

  it('charges the network fee on failed slippage without opening a position', () => {
    const s = emptyState(0);
    applyTrade(s, trade({ status: 'failed_slippage', cashDelta: -0.0001 }));
    expect(s.balances.bsc).toBeCloseTo(CHAINS.bsc.start - 0.0001);
    expect(s.positions).toEqual({});
  });
});

describe('avgPrices', () => {
  it('averages buys and sells of the current position by tokens, fees excluded', () => {
    const s = emptyState(0);
    // 0.99 net in for 1000 tokens at $500/BNB → $0.495; 1.98 net for 1000 → $0.99
    applyTrade(s, trade({ ts: 10, side: 'buy', amount: 1, platformFee: 0.01, qtyDelta: 1000, cashDelta: -1.01, mcapUsd: 1e6, priceUsd: 0.495 }));
    applyTrade(s, trade({ ts: 11, side: 'buy', amount: 2, platformFee: 0.02, qtyDelta: 1000, cashDelta: -2.02, mcapUsd: 2e6, priceUsd: 0.99 }));
    applyTrade(s, trade({ ts: 12, side: 'buy', status: 'failed_slippage', amount: 5, cashDelta: -0.0001 }));
    // a fill with no recorded market cap counts toward price but not toward the MC line
    applyTrade(s, trade({ ts: 12, side: 'buy', amount: 0.0101, platformFee: 0.0001, qtyDelta: 10, cashDelta: -0.0101, mcapUsd: null }));
    // sell 500 tokens: 1.2 gross (1.188 after 1% fee, minus 0.0001 network)
    applyTrade(s, trade({ ts: 13, side: 'sell', amount: 500, qtyDelta: -500, cashDelta: 1.188 - 0.0001, platformFee: 0.012, networkFee: 0.0001, mcapUsd: 3e6, priceUsd: 1.2 }));
    const a = avgPrices(s, 'bsc', '0xabc');
    expect(a.buyUsd).toBeCloseTo((0.99 + 1.98 + 0.01) * 500 / 2010);
    expect(a.buyMcap).toBeCloseTo(1.5e6);
    expect(a.sellUsd).toBeCloseTo((1.2 * 500) / 500);
    expect(a.sellMcap).toBe(3e6);
    expect([a.buys, a.sells]).toEqual([3, 1]);
  });

  it('starts fresh when a closed position is reopened', () => {
    const s = emptyState(0);
    applyTrade(s, trade({ ts: 1, side: 'buy', amount: 1, qtyDelta: 1000, cashDelta: -1 }));
    applyTrade(s, trade({ ts: 2, side: 'sell', qtyDelta: -1000, cashDelta: 2 }));
    applyTrade(s, trade({ ts: 3, side: 'buy', amount: 4, qtyDelta: 1000, cashDelta: -4 }));
    const a = avgPrices(s, 'bsc', '0xabc');
    expect(a.buyUsd).toBeCloseTo(4 * 500 / 1000);
    expect(a.sellUsd).toBeNull();
    expect(avgPrices(s, 'bsc', '0xnone').buyUsd).toBeNull();
  });
});

describe('filledMcap', () => {
  it('puts an entry where the fill actually paid, price impact included and our fee not', () => {
    // live case (edge, a thin Meteora curve): 2 SOL bought at a $20.6K market cap paid ~10% over spot
    const t = trade({ side: 'buy', amount: 2, platformFee: 0.02, qtyDelta: 1.98 / (1.1 * 3.81e-7), nativeUsd: 55, priceUsd: 3.81e-7 * 55, mcapUsd: 20_610 });
    expect(filledMcap(t)).toBeCloseTo(22_671, 0);
    expect(filledMcap({ ...t, mcapUsd: 0 })).toBe(0); // a drained pool has no market cap to scale
  });
});

describe('rounds', () => {
  it("folds a coin's buys and sells into one round trip with average entry/exit MC and P&L", () => {
    const s = emptyState(0);
    applyTrade(s, trade({ ts: 1, side: 'buy', qtyDelta: 1000, cashDelta: -0.1, mcapUsd: 100_000, priceUsd: 0.5 }));
    applyTrade(s, trade({ ts: 2, side: 'buy', qtyDelta: 1000, cashDelta: -0.1, mcapUsd: 300_000, priceUsd: 0.5 }));
    applyTrade(s, trade({ ts: 3, side: 'buy', status: 'failed_slippage', cashDelta: -0.0001 })); // ignored
    applyTrade(s, trade({ ts: 4, side: 'sell', qtyDelta: -500, cashDelta: 0.05, mcapUsd: 400_000, priceUsd: 0.05 }));
    applyTrade(s, trade({ ts: 5, side: 'sell', qtyDelta: -1500, cashDelta: 0.173, mcapUsd: 600_000, priceUsd: 0.173 * 500 / 1500 }));
    // a second round in the same coin, still open
    applyTrade(s, trade({ ts: 9, side: 'buy', qtyDelta: 10, cashDelta: -0.2, mcapUsd: 50_000, priceUsd: 50 }));

    const [latest, first] = rounds(s.trades);
    expect(first).toMatchObject({ open: false, openedAt: 1, lastAt: 5, buys: 2, sells: 2 });
    expect(first.spent).toBeCloseTo(0.2);
    expect(first.received).toBeCloseTo(0.223);
    expect(first.pnl).toBeCloseTo(0.023);
    expect(first.entryMcap).toBeCloseTo(200_000); // 1000 @ 100K + 1000 @ 300K
    expect(first.exitMcap).toBeCloseTo(550_000); // 500 @ 400K + 1500 @ 600K
    expect(latest).toMatchObject({ open: true, openedAt: 9, entryMcap: 50_000, exitMcap: null, sells: 0 });
    expect(latest.spent).toBeCloseTo(0.2);
  });

  it('keeps coins apart and returns nothing for no trades', () => {
    const s = emptyState(0);
    applyTrade(s, trade({ ts: 1, side: 'buy', qtyDelta: 1, cashDelta: -1 }));
    applyTrade(s, trade({ ts: 2, address: '0xdef', side: 'buy', qtyDelta: 1, cashDelta: -1 }));
    expect(rounds(s.trades).map((r) => r.address)).toEqual(['0xdef', '0xabc']);
    expect(rounds([])).toEqual([]);
  });
});

describe('instant presets', () => {
  it('scale per chain and survive migration of older saves', () => {
    const d = emptyState(0).settings.instant;
    expect(d.buy.solana[0].values).toEqual([0.01, 0.1, 0.5, 1]);
    expect(d.buy.bsc[0].values).toEqual([0.0015, 0.015, 0.075, 0.15]);
    expect(d.sell[0].values).toEqual([10, 25, 50, 100]);
    const old = migrate({ schema: 1, settings: { speed: 'turbo' } }, 0);
    expect(old.settings.mode).toBe('instant');
    expect(old.settings.instant.buy.robinhood).toHaveLength(3);
  });
});

describe('precheck', () => {
  it('rejects buys over balance and sells with no position', () => {
    const s = emptyState(0);
    expect(precheck(s, 'solana', 'buy', 0, 'x', 'fast')).toBe('Enter an amount');
    expect(precheck(s, 'solana', 'buy', CHAINS.solana.start, 'x', 'fast')).toMatch(/Not enough SOL/);
    expect(precheck(s, 'solana', 'buy', 1, 'x', 'fast')).toBeNull();
    expect(precheck(s, 'robinhood', 'sell', 1, 'x', 'fast')).toMatch(/don't hold/);
  });
});

describe('orders, migration and summary', () => {
  const base: Order = { ...TOKEN, id: 'o', createdAt: 0, kind: 'sl', side: 'sell', targetMcap: 100, dir: 'below', pct: 100, status: 'open' };

  it('fires orders only when the trigger is crossed', () => {
    expect(orderHit(base, 101)).toBe(false);
    expect(orderHit(base, 100)).toBe(true);
    expect(orderHit({ ...base, dir: 'above' }, 99)).toBe(false);
    expect(orderHit({ ...base, status: 'cancelled' }, 1)).toBe(false);
    expect(orderHit(base, null)).toBe(false);
    // a drained (rugged) pool: stop-losses and other sells fire at 0, buys never fire into it
    const drained = { drained: true, context: { mcap_usd: null } };
    expect(orderHit(base, triggerMcap('sell', drained))).toBe(true);
    expect(orderHit({ ...base, side: 'buy' }, triggerMcap('buy', drained))).toBe(false);
    expect(triggerMcap('sell', { context: { mcap_usd: 5_000 } })).toBe(5_000);
  });

  it('migrates unknown or old saves to a fresh wallet with every chain', () => {
    expect(migrate(null, 5).balances).toEqual({ solana: 10, bsc: 1.5, robinhood: 0.4 });
    const partial = migrate({ schema: 1, balances: { solana: 3 }, settings: { speed: 'turbo' } }, 5);
    expect(partial.balances).toEqual({ solana: 3, bsc: 1.5, robinhood: 0.4 });
    expect(partial.settings.speed).toBe('turbo');
    expect(partial.settings.slippageBps).toBe(1500);
  });

  it('values open positions at exit value and reports P&L against the start', () => {
    const s = emptyState(0);
    applyTrade(s, trade({ side: 'buy', qtyDelta: 9000, cashDelta: -1 }), { pool: POOL, mcapUsd: 1e6 });
    const sum = summary(s, { solana: 100, bsc: 500, robinhood: 2000 });
    const exit = exitValue(POOL, 'bsc', 9000, 'fast');
    expect(sum.valueUsd).toBeCloseTo((s.balances.solana * 100) + (s.balances.bsc * 500) + (s.balances.robinhood * 2000) + exit * 500);
    expect(sum.openUsd).toBeCloseTo((exit - 1) * 500);
    expect(sum.winRate).toBeNull();
  });

  it('counts closed rounds within ±5% as breakeven, and can total one chain only', () => {
    const s = emptyState(0);
    const round = (address: string, back: number, chain: 'bsc' | 'solana' = 'bsc') => [
      trade({ chain, address, id: `${address}-b`, ts: 1, side: 'buy', qtyDelta: 100, cashDelta: -1 }),
      trade({ chain, address, id: `${address}-s`, ts: 2, side: 'sell', qtyDelta: -100, cashDelta: back }),
    ];
    s.trades = [...round('0xw', 1.2), ...round('0xe', 0.97), ...round('0xe2', 1.05), ...round('0xl', 0.7), ...round('sol1', 2, 'solana')];
    const bsc = summary(s, { solana: 100, bsc: 500, robinhood: 2000 }, undefined, 'bsc');
    expect([bsc.wins, bsc.losses, bsc.breakeven]).toEqual([1, 1, 2]);
    expect(bsc.winRate).toBe(0.5);
    expect(bsc.valueUsd).toBeCloseTo(s.balances.bsc * 500);
    const all = summary(s, { solana: 100, bsc: 500, robinhood: 2000 });
    expect([all.wins, all.losses, all.breakeven]).toEqual([2, 1, 2]);
  });
});

describe('repairTrade', () => {
  const t = (priceUsd: number, mcapUsd: number) =>
    ({ status: 'filled', qtyDelta: 1_000_000, cashDelta: -0.1, nativeUsd: 56, priceUsd, mcapUsd }) as unknown as Trade;

  it('rescales a fill recorded at a broken price to what it paid', () => {
    const fixed = repairTrade(t(5.6e-12, 0.0056)); // paid 0.1 SOL for 1M tokens: $5.6e-6 each
    expect(fixed.priceUsd).toBeCloseTo(5.6e-6, 12);
    expect(fixed.mcapUsd).toBeCloseTo(5_600, 3);
  });

  it('leaves normal fills alone (fees and impact stay well under 10x)', () => {
    const ok = t(5e-6, 5_000);
    expect(repairTrade(ok)).toBe(ok);
  });
});

describe('repairMcap', () => {
  // live case (BSC): 0.1 BNB at $438 bought 383K tokens ($0.0001144 each) of a 1B coin, recorded at a 208M-supply $23.8K
  const buy = (priceUsd: number, mcapUsd: number) =>
    trade({ amount: 0.1, platformFee: 0.001, qtyDelta: 0.099 * 438 / 0.0001144, cashDelta: -0.10005, nativeUsd: 438, priceUsd, mcapUsd });

  it('re-derives a market cap recorded with the wrong supply from what the fill paid', () => {
    const fixed = repairMcap(buy(0.0001144, 23_800), 1e9);
    expect(fixed.mcapUsd).toBeCloseTo(114_400, -1);
    expect(fixed.priceUsd).toBeCloseTo(0.0001144, 9);
  });

  it('leaves fills alone whose market cap already fits (a right market cap with a wrong price included)', () => {
    const right = buy(0.0001144, 114_400);
    expect(repairMcap(right, 1e9)).toBe(right);
    const fromChart = buy(0.00055, 114_400); // chart tick: right market cap, price off by the old supply
    expect(repairMcap(fromChart, 1e9)).toBe(fromChart);
    const rug = trade({ side: 'sell', qtyDelta: -1000, cashDelta: -0.0009, mcapUsd: 0 });
    expect(repairMcap(rug, 1e9)).toBe(rug);
  });
});

describe('initialsPct', () => {
  it('sells just enough to take back what is still in (rounded up to 0.1%)', () => {
    expect(initialsPct({ qty: 1000, bought: 1, sold: 0 }, 3)).toBe(33.4); // 1 in, worth 3: sell a third
    expect(initialsPct({ qty: 1000, bought: 2, sold: 0.5 }, 3)).toBe(50); // 1.5 still in after an earlier sale
  });
  it('is null when it would sell everything, nothing is held, or the initials are already out', () => {
    expect(initialsPct({ qty: 1000, bought: 1, sold: 0 }, 0.8)).toBeNull(); // down: not worth what went in
    expect(initialsPct({ qty: 1000, bought: 1, sold: 0 }, 1)).toBeNull();
    expect(initialsPct({ qty: 0, bought: 1, sold: 2 }, 0)).toBeNull();
    expect(initialsPct({ qty: 500, bought: 1, sold: 1.2 }, 2)).toBeNull(); // already took more than went in
  });
});

describe('triggerProblem', () => {
  it('accepts limit buys and stop losses below the price, take profits above it', () => {
    expect(triggerProblem('limit', 70_000, 80_000)).toBeNull();
    expect(triggerProblem('sl', 50_000, 80_000)).toBeNull();
    expect(triggerProblem('tp', 160_000, 80_000)).toBeNull();
  });
  it('refuses a trigger on the side that would fire at once', () => {
    expect(triggerProblem('sl', 160_000, 80_000)).toMatch(/stop loss must be below/); // the TP target carried over
    expect(triggerProblem('tp', 70_000, 80_000)).toMatch(/take profit must be above/);
    expect(triggerProblem('limit', 90_000, 80_000)).toMatch(/limit buy must be below.*Market/);
    expect(triggerProblem('limit', 0, 80_000)).toMatch(/Enter a target/);
  });
  it('lets an order wait when there is no price to compare with', () => {
    expect(triggerProblem('sl', 50_000, 0)).toBeNull();
  });
});
