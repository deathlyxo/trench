import { describe, expect, it } from 'vitest';
import { base58, decodeAddress, decodePumpCurve, decodePumpSwapPool, decodeV2Reserves, pumpSwapReserves, tickFromReserves, fromBase58, pumpCurveAddress } from './pools.ts';
import { streamKind } from './stream.ts';

const WSOL = 'So11111111111111111111111111111111111111112';
const u64le = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};
const decode58 = (s: string) => {
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(A.indexOf(c));
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) { out[i] = Number(n & 255n); n >>= 8n; }
  return out;
};

describe('pool decoders', () => {
  it('base58-encodes public keys (wrapped SOL)', () => {
    expect(base58(decode58(WSOL))).toBe(WSOL);
  });

  it('pump.fun curve: virtual reserves, nothing once graduated', () => {
    // live values read on 2026-12-14: 1,064,021,449.582309 tokens and 35.673363429 SOL
    const data = new Uint8Array(206);
    data.set(u64le(1_064_021_449_582_309n), 8);
    data.set(u64le(35_673_363_429n), 16);
    const r = decodePumpCurve(data)!;
    expect(r.solReserve / r.tokenReserve).toBeCloseTo(3.3527e-8, 11); // DexScreener showed 0.00000003352
    data[48] = 1;
    expect(decodePumpCurve(data)).toBeNull();
  });

  it('PumpSwap: vaults and the virtual quote reserve; native side found either way round', () => {
    const data = new Uint8Array(301);
    const mint = '2GkHXhhbv36vQ9evwFDQTWfEYAF1oUZYutj6o9BFpump';
    data.set(decode58(mint), 43);
    data.set(decode58(WSOL), 75);
    data.set(u64le(17_503_109_130n), 245);
    const pool = decodePumpSwapPool(data)!;
    expect(pool.baseMint).toBe(mint);
    expect(pool.quoteMint).toBe(WSOL);
    expect(pool.virtualQuote).toBe(17_503_109_130n);
    // live read: 61,056,474.139753 tokens, 405.770641522 SOL in the vaults; trades printed ~6.9e-6 SOL
    const r = pumpSwapReserves(pool, { raw: 61_056_474_139_753n, decimals: 6 }, { raw: 405_770_641_522n, decimals: 9 }, WSOL)!;
    expect(r.solReserve).toBeCloseTo(423.27375, 4);
    expect(r.solReserve / r.tokenReserve).toBeCloseTo(6.9325e-6, 9);
    const flipped = pumpSwapReserves({ ...pool, baseMint: WSOL, quoteMint: mint, virtualQuote: 0n }, { raw: 2_000_000_000n, decimals: 9 }, { raw: 1_000_000n, decimals: 6 }, WSOL)!;
    expect(flipped).toEqual({ solReserve: 2, tokenReserve: 1 });
    expect(pumpSwapReserves({ ...pool, quoteMint: 'USDC' }, { raw: 1n, decimals: 0 }, { raw: 1n, decimals: 0 }, WSOL)).toBeNull();
  });

  it('v2 getReserves and eth_call words', () => {
    const word = (n: bigint) => n.toString(16).padStart(64, '0');
    expect(decodeV2Reserves('0x' + word(123n) + word(456n) + word(0n))).toEqual([123n, 456n]);
    expect(decodeV2Reserves('0x')).toBeNull();
    expect(decodeAddress('0x000000000000000000000000BB4CDB9CBD36B01BD1CBAEBF2DE08D9173BC095C')).toBe('0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c');
  });

  it('turns reserves into a market cap with the API supply', () => {
    const api = { priceUsd: 0.001, nativeUsd: 500, context: { mcap_usd: 1_000_000 } as never };
    const t = tickFromReserves({ solReserve: 2.2, tokenReserve: 1_000_000 }, api, 7)!; // 0.0000022 BNB = $0.0011
    expect(t.priceUsd).toBeCloseTo(0.0011);
    expect(t.mcapUsd).toBeCloseTo(1_100_000);
    expect(t).toMatchObject({ source: 'chain', ts: 7, pool: { solReserve: 2.2 } });
  });

  it('streams only pools the free endpoints can serve', () => {
    const m = (chain: string, dex: string, labels: string[] = []) => ({ chain, labels, context: { dex } }) as never;
    expect(streamKind(m('solana', 'pumpfun'))).toBe('pump-curve');
    expect(streamKind(m('solana', 'pumpswap'))).toBe('pumpswap');
    expect(streamKind(m('solana', 'raydium'))).toBeNull();
    expect(streamKind(m('bsc', 'pancakeswap', ['v2']))).toBe('v2');
    expect(streamKind(m('bsc', 'pancakeswap', ['v3']))).toBeNull();
    expect(streamKind(m('robinhood', 'uniswap', ['v2']))).toBeNull();
  });
});

describe('pumpCurveAddress', () => {
  // mint → bonding curve, as DexScreener reports them (pairAddress of the pumpfun pair)
  it.each([
    ['5PHg7DwwyPgMc4x8kWnvfLmyy5RFDY1DBDMzqQVMQG1D', 'DNbZqnkxDvKH5LzjbPMNmntVuzhEmu1AEdP3EZPRdnGw'],
    ['HeSRqgFdkU7fejEDQZWkPnT1unyvKqy2iDuQa6gBpump', 'J6iqwLHyWuugpoFiYxf7nUkDwR6Mno4DxZH3PuVXDqcU'],
    ['33eZfcVm3eWgmFWJRzETM2WHcD3Z6EiAXQpTxUKN2Anq', '8PLbcEuf7deZJk9w14WARUzc7bNJJ2A2qhTDWuwBgXDx'],
  ])('derives the curve of %s', async (mint, curve) => {
    expect(await pumpCurveAddress(mint)).toBe(curve);
  });

  it('round-trips base58', () => {
    const a = 'HeSRqgFdkU7fejEDQZWkPnT1unyvKqy2iDuQa6gBpump';
    expect(base58(fromBase58(a))).toBe(a);
  });
});

describe('PumpSwap pool with SOL as its base', () => {
  // live pool KUzbDuNg…: base WSOL (208.67 SOL), quote the coin (50.18M at 6 decimals), and ~2^64 at the virtual offset
  const WSOL = 'So11111111111111111111111111111111111111112';
  const pool = { baseMint: WSOL, quoteMint: 'F2Ggnxf7LBuSgNC7hDvCU5R8PN4kY1p95KFhLHigicwB', baseVault: '', quoteVault: '', virtualQuote: 18446744073659287596n };
  it('ignores the virtual field and prices from the vaults', () => {
    const r = pumpSwapReserves(pool, { raw: 208_670_460_133n, decimals: 9 }, { raw: 50_178_797_458_956n, decimals: 6 }, WSOL)!;
    expect(r.solReserve).toBeCloseTo(208.67, 2);
    expect(r.tokenReserve).toBeCloseTo(50_178_797.46, 1);
  });
});

describe('pump.fun curve quote token', () => {
  it('is SOL when the quote bytes are zero, the mint otherwise', async () => {
    const { pumpCurveQuote } = await import('../../../supabase/functions/_shared/solana.ts');
    const sol = new Uint8Array(206);
    expect(pumpCurveQuote(sol)).toBeNull();
    const other = new Uint8Array(206);
    other.set(fromBase58('Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'), 83); // NVDAx
    expect(pumpCurveQuote(other)).toBe('Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh');
  });
});
