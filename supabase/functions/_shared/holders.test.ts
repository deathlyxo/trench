import { describe, expect, it } from 'vitest';
import { computeStats, ownerKey, topWallets } from './holders.ts';

// real wallets (ordinary keys) and a real pool (program-owned) from a live coin
const W = ['AkCr1AoAvEK7jBZyW6TsMaXtxGLQGZsjnzdjpQUmGH3h', 'FhkqwQBf1vagrUZBb2mJMnTroJ449ekn7trNmFdhrEvS', '7Qa4rFnNooKdbVz2zE6aXZJjvZKbm8b5rNUg3NHySqyt', 'D9kigjgHQBgBDLaSmDPkWZcEo9qZbQPAzVxB1sQpGwc7'];
const POOL = 'FGsp5jjxcVCE5aGEMvN2dLEqj7GRewpF2MJVJjJark3i';
const SUPPLY = 1_000_000_000n;

describe('computeStats', () => {
  // holders are keyed by ownerKey (the owner's bytes as hex), as holdersOf stores them
  const byOwner = new Map<string, bigint>([[POOL, 800_000_000n], [W[0]!, 50_000_000n], [W[1]!, 30_000_000n], [W[2]!, 20_000_000n], [W[3]!, 10_000_000n]].map(([o, a]) => [ownerKey(o as string), a as bigint]));

  it('counts holders, leaves the pool out of Top 10, finds the dev', () => {
    const s = computeStats(SUPPLY, byOwner, false, W[3]!, null, null);
    expect(s.holders).toBe(5);
    expect(s.top10Pct).toBe(11); // 5 + 3 + 2 + 1 %, not the pool's 80%
    expect(s.devPct).toBe(1);
    expect(s.bundlerPct).toBeNull();
  });

  it('bundlers bought in the creation block, snipers in the next few', () => {
    const early = { creationSlot: 100, buyers: new Map([[W[0]!, 100], [W[1]!, 102], [W[2]!, 110]]) };
    const s = computeStats(SUPPLY, byOwner, false, null, early, new Set([W[2]!]));
    expect(s.bundlerPct).toBe(5); // W0 still holds 5%
    expect(s.sniperPct).toBe(3); // W1 bought 2 blocks later; W2 (10 blocks later) is neither
    expect(s.freshPct).toBe(2);
  });

  it('picks the largest wallets for the fresh check, skipping pools', () => {
    expect(topWallets(byOwner, 2)).toEqual([W[0], W[1]]);
  });
});
