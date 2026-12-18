import { describe, expect, it } from 'vitest';
import { applyTick, marketFromGecko, marketFromPairs, tokenFromPair, withLive, inSlot } from './market.ts';
import { withReading } from './market.ts';

const NOW = 1_800_000_000_000;
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const TOKEN = '0x904E472A83d66E7daB888baA07ba78ADf3937777';

describe('marketFromPairs', () => {
  it('BSC: native-quoted pool, address case ignored, deepest pool wins', () => {
    const pairs = [
      { dexId: 'pancakeswap', pairAddress: '0xp1', baseToken: { address: TOKEN, symbol: 'BURN', name: 'Burn' }, quoteToken: { address: WBNB }, priceUsd: '0.00003168', priceNative: '0.00000007115', liquidity: { usd: 8362, base: 131_907_991, quote: 9.3945 }, marketCap: 6590, pairCreatedAt: NOW - 60_000 },
      { dexId: 'tiny', pairAddress: '0xp2', baseToken: { address: TOKEN }, quoteToken: { address: WBNB }, priceUsd: '0.00003', priceNative: '0.00000007', liquidity: { usd: 10, base: 100, quote: 0.01 } },
    ];
    const m = marketFromPairs('bsc', pairs, TOKEN.toLowerCase(), null, NOW)!;
    expect(m.address).toBe(TOKEN.toLowerCase());
    expect(m.context.pair).toBe('0xp1');
    expect(m.pool).toEqual({ solReserve: 9.3945, tokenReserve: 131_907_991 });
    expect(m.nativeUsd).toBeCloseTo(0.00003168 / 0.00000007115);
    expect(m.context.age_s).toBe(60);
    expect(m.estimated).toBe(false);
  });

  it('Robinhood: stablecoin-quoted pool is converted to native-equivalent reserves', () => {
    const pairs = [{ dexId: 'uniswap', baseToken: { address: TOKEN }, quoteToken: { address: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', symbol: 'USDG' }, priceUsd: '0.002', priceNative: '0.002', liquidity: { usd: 4000, base: 1_000_000, quote: 2000 } }];
    expect(marketFromPairs('robinhood', pairs, TOKEN, null)).toBeNull(); // needs the ETH price
    const m = marketFromPairs('robinhood', pairs, TOKEN, 2000)!;
    expect(m.pool.tokenReserve).toBe(1_000_000);
    expect(m.pool.solReserve).toBeCloseTo(1); // $2000 of tokens = 1 ETH
    expect(m.nativeUsd).toBe(2000);
  });

  it('Robinhood: the zero address counts as native ETH', () => {
    const pairs = [{ dexId: 'uniswap', baseToken: { address: TOKEN }, quoteToken: { address: '0x0000000000000000000000000000000000000000' }, priceUsd: '0.000003060', priceNative: '0.000000002080', liquidity: { usd: 3030, base: 901_026_433, quote: 0.1855 } }];
    const m = marketFromPairs('robinhood', pairs, TOKEN, null)!;
    expect(m.pool.solReserve).toBe(0.1855);
    expect(m.nativeUsd).toBeCloseTo(1471, 0);
  });

  it('Solana: pump.fun curve reserves derived from price', () => {
    const mint = 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump';
    const pairs = [{ dexId: 'pumpfun', baseToken: { address: mint, symbol: 'P' }, quoteToken: { address: 'So11111111111111111111111111111111111111112' }, priceUsd: '0.0000058', priceNative: '0.0000000300' }];
    const m = marketFromPairs('solana', pairs, mint, null)!;
    expect(m.estimated).toBe(true);
    expect(m.pool.solReserve / m.pool.tokenReserve).toBeCloseTo(0.00000003, 12);
    expect(m.pool.solReserve * m.pool.tokenReserve).toBeCloseTo(30 * 1_073_000_000, 0);
    // priced below the curve's start: no negative liquidity
    const low = marketFromPairs('solana', [{ ...pairs[0], priceNative: '0.00000001', priceUsd: '0.00000058' }], mint, null)!;
    expect(low.context.liq_usd).toBe(0);
  });

  it('ignores pairs for other tokens and untrusted junk', () => {
    expect(marketFromPairs('bsc', [{ baseToken: { address: '0xother' }, priceUsd: '1' }], TOKEN, 500)).toBeNull();
    expect(marketFromPairs('bsc', { not: 'an array' }, TOKEN, 500)).toBeNull();
    const m = marketFromPairs('bsc', [{ baseToken: { address: TOKEN, symbol: 'X'.repeat(99) }, quoteToken: { address: WBNB }, priceUsd: '1', priceNative: '0.002', liquidity: { usd: 2, base: 1, quote: 0.002 }, info: { imageUrl: 'javascript:alert(1)' } }], TOKEN, null)!;
    expect(m.symbol).toHaveLength(32);
    expect(m.image).toBe('');
  });
});

describe('marketFromGecko', () => {
  it('builds an estimated pool from GeckoTerminal depth', () => {
    const json = {
      data: [{
        attributes: { address: '0xpool', reserve_in_usd: '10000', base_token_price_usd: '0.01', base_token_price_native_currency: '0.00002', market_cap_usd: null, fdv_usd: '50000', pool_created_at: new Date(NOW - 3_600_000).toISOString() },
        relationships: { base_token: { data: { id: `bsc_${TOKEN.toLowerCase()}` } }, dex: { data: { id: 'four-meme' } } },
      }],
      included: [{ id: `bsc_${TOKEN.toLowerCase()}`, attributes: { name: 'Four', symbol: 'FOUR', image_url: 'missing.png' } }],
    };
    const m = marketFromGecko('bsc', json, TOKEN, NOW)!;
    expect(m.symbol).toBe('FOUR');
    expect(m.image).toBe('');
    expect(m.nativeUsd).toBeCloseTo(500);
    expect(m.pool.solReserve).toBeCloseTo(10); // $5k per side / $500
    expect(m.pool.solReserve / m.pool.tokenReserve).toBeCloseTo(0.00002, 10);
    expect(m.context.mcap_usd).toBe(50000);
    expect(m.context.dex).toBe('four-meme');
    expect(m.context.age_s).toBe(3600);
  });
});

describe('tokenFromPair', () => {
  it('takes the meme side of a pair, even when it is listed as the quote', () => {
    expect(tokenFromPair('bsc', { pairs: [{ baseToken: { address: TOKEN }, quoteToken: { address: WBNB } }] })).toBe(TOKEN.toLowerCase());
    expect(tokenFromPair('bsc', { pairs: [{ baseToken: { address: WBNB, symbol: 'WBNB' }, quoteToken: { address: TOKEN } }] })).toBe(TOKEN.toLowerCase());
    expect(tokenFromPair('bsc', { pairs: null })).toBeNull();
  });
});

describe('withLive', () => {
  it('reprices along the constant-product curve when a newer chart tick arrives', () => {
    const m = marketFromPairs('bsc', [{ baseToken: { address: TOKEN }, quoteToken: { address: WBNB }, priceUsd: '0.001', priceNative: '0.000002', liquidity: { usd: 2000, base: 1_000_000, quote: 2 }, marketCap: 1_000_000 }], TOKEN, null, 1000)!;
    expect(withLive(m, 2000)).toBe(m); // no tick yet
    applyTick('bsc', TOKEN, { mcapUsd: 1_210_000, priceUsd: 0.00121, ts: 1500, source: 'chart' });
    const live = withLive(m, 2000);
    expect(live.live).toBe('chart');
    expect(live.context.mcap_usd).toBe(1_210_000);
    expect(live.pool.solReserve).toBeCloseTo(2 * 1.1);
    expect(live.pool.tokenReserve).toBeCloseTo(1_000_000 / 1.1);
    expect(live.pool.solReserve * live.pool.tokenReserve).toBeCloseTo(2 * 1_000_000); // k unchanged
    expect(withLive(m, 1500 + 13_000)).toBe(m); // stale tick is ignored
    expect(withLive({ ...m, updatedAt: 1600 }, 2000).live).toBe('chart'); // a later API fetch doesn't knock out a live tick
    // a chain tick carries exact reserves and beats later API reads (the API lags the chain)
    applyTick('bsc', TOKEN, { mcapUsd: 1_100_000, priceUsd: 0.0011, ts: 1700, source: 'chain', pool: { solReserve: 2.2, tokenReserve: 1_000_000 } });
    const chain = withLive({ ...m, updatedAt: 5000 }, 6000);
    expect(chain.live).toBe('chain');
    expect(chain.pool).toEqual({ solReserve: 2.2, tokenReserve: 1_000_000 });
    // while the chain streams this token, chart ticks for it are ignored
    applyTick('bsc', TOKEN, { mcapUsd: 9e9, priceUsd: 9, ts: 1800, source: 'chart' });
    expect(withLive(m, 2000).context.mcap_usd).toBe(1_100_000);
    expect(withLive(m, 1700 + 121_000)).toBe(m); // chain tick expires after 2 min without a swap
  });
});

describe('DexScreener prices off by a decimals factor', () => {
  // seen live: a Meteora curve coin listed at $0.43 market cap while its reserves (and real trades) said ~$95K
  const MINT = 'ENcBgt7nKg3598ovp4TZZKVbM7xPbaj6LxY47ujxRv9s';
  const pair = (priceNative: number) => [{
    chainId: 'solana', dexId: 'meteoradbc', pairAddress: '45Qvg9ZCdR8aF4iUP2XR6gkpyBPHVd5UudyCCbPK7za7',
    baseToken: { address: MINT, symbol: 'X', name: 'X' },
    quoteToken: { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL' },
    priceNative: String(priceNative), priceUsd: String(priceNative * 56),
    liquidity: { usd: 11_200, base: 100_000_000, quote: 100 }, // 100 SOL for 100M tokens: 1e-6 SOL each
    marketCap: priceNative * 56 * 1e9,
  }];

  it('takes price and market cap from the reserves when DexScreener is far off', () => {
    const m = marketFromPairs('solana', pair(1e-12), MINT, 56)!;
    expect(m.priceUsd).toBeCloseTo(5.6e-5, 10);
    expect(m.context.mcap_usd).toBeCloseTo(56_000, 0);
  });

  it('keeps DexScreener figures that agree with the reserves', () => {
    const m = marketFromPairs('solana', pair(1.2e-6), MINT, 56)!; // 20% off: fees, a stale tick
    expect(m.context.mcap_usd).toBeCloseTo(1.2e-6 * 56 * 1e9, 0);
  });
});

describe('withReading', () => {
  it('builds an unlisted coin\'s market on its own chain and address, never Solana\'s', () => {
    // live case: a fresh flap.sh coin on RH (no listing yet) showed as a SOL coin and set SOL's price to ETH's
    const reading = { mcapUsd: 3245, priceUsd: 3.245e-6, nativeUsd: 1451, source: 'chain-pool' as const, dex: 'flapsh', pair: '0xportal',
      reserves: { solReserve: 2.4755, tokenReserve: 1.107e9 }, estimated: false, taxBps: 900 };
    const m = withReading(null, reading, 'robinhood', '0xda778d60cc2411f74bc2b0bf64ec651d9e707777', { name: 'Aid', symbol: 'AID' })!;
    expect(m.chain).toBe('robinhood');
    expect(m.address).toBe('0xda778d60cc2411f74bc2b0bf64ec651d9e707777');
    expect(m.symbol).toBe('AID');
    expect(m.nativeUsd).toBe(1451);
    expect(m.context.mcap_usd).toBe(3245);
    expect(m.pool.taxBps).toBe(900);
  });
});


describe('inSlot', () => {
  it('runs at most 4 background reads at once and runs them all', async () => {
    let running = 0;
    let peak = 0;
    const job = () => inSlot(async () => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return 1;
    });
    const done = await Promise.all(Array.from({ length: 12 }, job));
    expect(done).toHaveLength(12);
    expect(peak).toBe(4);
  });
});
