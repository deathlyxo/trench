import { describe, expect, it } from 'vitest';
import { checkTrade, parseSync, toAtoms, toUnits, type ServerMarket, type SyncTrade } from './verify.ts';

const now = 1_800_000_000_000;
const base: SyncTrade = {
  key: 'trade-key-1234',
  chain: 'solana',
  address: 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump',
  side: 'buy',
  native: 0.1, // 0.1 SOL at $56 = $5.60
  qty: 1_000_000, // tokens: $0.0000056 each, $5.6K market cap at 1B supply
  fee: 0.001,
  mcapUsd: 5_600,
  at: now - 2_000,
  symbol: 'TEST',
  name: 'Test',
};
const market: ServerMarket = { mcapUsd: 5_600, priceUsd: 0.0000056, nativeUsd: 56, source: 'dexscreener' };

describe('parseSync', () => {
  it('accepts a well-formed trade and lowercases EVM addresses', () => {
    expect(parseSync(base)).toEqual(base);
    const evm = parseSync({ ...base, chain: 'bsc', address: '0x0ADc17C6ff67667d03e01c2Da72E08BF1AE97777' });
    expect('address' in evm && evm.address).toBe('0x0adc17c6ff67667d03e01c2da72e08bf1ae97777');
  });

  it('refuses malformed input', () => {
    expect(parseSync(null)).toEqual({ error: 'bad_body' });
    expect(parseSync({ ...base, chain: 'eth' })).toEqual({ error: 'unsupported_chain' });
    expect(parseSync({ ...base, address: '0x0adc17c6ff67667d03e01c2da72e08bf1ae97777' })).toEqual({ error: 'bad_address' });
    expect(parseSync({ ...base, key: 'short' })).toEqual({ error: 'bad_key' });
    expect(parseSync({ ...base, qty: -1 })).toEqual({ error: 'bad_amounts' });
    expect(parseSync({ ...base, mcapUsd: Number.NaN })).toEqual({ error: 'bad_amounts' });
    expect(parseSync({ ...base, fee: 5 })).toEqual({ error: 'bad_fee' });
  });

  it('accepts a sell into a drained pool: no market cap, proceeds below its fees', () => {
    const rug = { ...base, side: 'sell' as const, native: -0.0009, fee: 0.001, mcapUsd: 0 };
    expect(parseSync(rug)).toEqual(rug);
    expect(parseSync({ ...rug, native: -0.002 })).toEqual({ error: 'bad_amounts' }); // can't lose more than the fees
    expect(parseSync({ ...base, native: 0 })).toEqual({ error: 'bad_amounts' }); // a buy always spends something
  });

  it('keeps names short and as text', () => {
    const t = parseSync({ ...base, symbol: 'X'.repeat(100) });
    expect('symbol' in t && t.symbol).toHaveLength(32);
  });
});

describe('checkTrade', () => {
  it('confirms a trade the server reading agrees with', () => {
    expect(checkTrade(base, market, now)).toBeNull();
    expect(checkTrade({ ...base, mcapUsd: 6_300 }, market, now)).toBeNull(); // +12.5%: within the second or two
  });

  it('refuses a market cap the server does not see', () => {
    expect(checkTrade({ ...base, mcapUsd: 700 }, market, now)).toBe('mcap_mismatch'); // the SOL-chart bug's ~56x
    expect(checkTrade({ ...base, mcapUsd: 7_000 }, market, now)).toBe('mcap_mismatch'); // +25%
  });

  it('refuses amounts that do not match the price', () => {
    expect(checkTrade({ ...base, qty: 10_000_000 }, market, now)).toBe('amount_mismatch'); // 10x the tokens for the money
  });

  it('confirms a sell at market cap 0 only when the server also sees the pool drained', () => {
    const rug: SyncTrade = { ...base, side: 'sell', native: -0.0009, mcapUsd: 0 };
    const drained: ServerMarket = { mcapUsd: 0, priceUsd: 0, nativeUsd: 56, source: 'pumpswap', drained: true };
    expect(checkTrade(rug, drained, now)).toBeNull();
    expect(checkTrade(rug, market, now)).toBe('mcap_mismatch');
    expect(checkTrade(base, drained, now)).toBe('mcap_mismatch');
  });

  it('refuses late or unpriced trades', () => {
    expect(checkTrade({ ...base, at: now - 120_000 }, market, now)).toBe('stale');
    expect(checkTrade({ ...base, at: now + 60_000 }, market, now)).toBe('stale');
    expect(checkTrade(base, null, now)).toBe('no_server_price');
  });
});

describe('units', () => {
  it('stores coin amounts as 1e9 units and tokens as atoms', () => {
    expect(toUnits(0.1)).toBe(100_000_000n);
    expect(toUnits(1.5)).toBe(1_500_000_000n); // BNB too: nano-BNB
    expect(toAtoms(1_000_000, 6)).toBe(1_000_000_000_000n);
  });
});

describe('pool from the extension', () => {
  it('accepts a Solana pool address and refuses anything else', () => {
    const pool = 'KUzbDuNgpZ3d9w7JwRu6ZqJBr2F8DtdDzqKgZ3V4mAqL';
    const ok = parseSync({ ...base, pool });
    expect('pool' in ok && ok.pool).toBe(pool);
    expect(parseSync({ ...base, pool: 'not a pool' })).toEqual({ error: 'bad_pool' });
    expect(parseSync({ ...base, chain: 'bsc', address: '0x0adc17c6ff67667d03e01c2da72e08bf1ae97777', pool })).toEqual({ error: 'bad_pool' });
  });
});
