import { describe, expect, it } from 'vitest';
import { marketFromGecko, marketFromPairs, tokenFromPair } from './market.ts';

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
