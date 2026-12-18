// Launchpad and pool decoders on the live values they were checked against (18 Dec 2026): each must give the price the
// launchpad itself or DexScreener showed at the time.
import { describe, expect, it } from 'vitest';
import { decodeDammV2, decodeDbcConfig, decodeDbcPool, decodeLaunchLab, dbcReserves, fromBase58, sqrtReserves } from './solana.ts';
import { flapCurve, fourMemeCurve, fourMemeGraduated, v4Reserves } from './evm-curves.ts';

/** An account buffer with an 8-byte discriminator and fields written at their offsets. */
function account(size: number, disc: string, fields: [number, 'u8' | 'u64' | 'u128' | 'key', bigint | number | string][]): Uint8Array {
  const b = new Uint8Array(size);
  b.set(disc.match(/../g)!.map((h) => parseInt(h, 16)), 0);
  const v = new DataView(b.buffer);
  for (const [o, t, x] of fields) {
    if (t === 'u8') b[o] = Number(x);
    else if (t === 'u64') v.setBigUint64(o, BigInt(x), true);
    else if (t === 'u128') { v.setBigUint64(o, BigInt(x) & (2n ** 64n - 1n), true); v.setBigUint64(o + 8, BigInt(x) >> 64n, true); }
    else b.set(fromBase58(String(x)), o);
  }
  return b;
}
const MINT = 'DqdpgX6cwdKRh5NSLcjGAeSAmQ77WSgFESqbyheahm7U';
const WSOL = 'So11111111111111111111111111111111111111112';

describe('Solana launchpad pools', () => {
  it('Meteora DBC: price from the sqrt price, depth from the active curve segment', () => {
    const pool = decodeDbcPool(account(424, 'd5e005d16245775c', [[136, 'key', MINT], [240, 'u64', 10870271107n], [280, 'u128', 604666774984038108n]]))!;
    const config = decodeDbcConfig(account(1048, '1a6c0e7b74e6812b', [[8, 'key', WSOL], [408, 'u128', 611809286962066562n], [424, 'u128', 6180522389145155311860535845575n]]))!;
    expect(pool.baseMint).toBe(MINT);
    expect(config.quoteMint).toBe(WSOL);
    const r = dbcReserves(pool, config)!;
    const tokens = Number(r.x) / 1e6;
    const sol = Number(r.y) / 1e9;
    expect(tokens).toBeCloseTo(10_221_369, -2);
    expect(sol).toBeCloseTo(10.98, 2);
    expect(sol / tokens).toBeCloseTo(1.0745e-6, 9); // DexScreener 1.077e-6
  });

  it('Meteora DAMM v2: full-range virtual reserves equal the real ones', () => {
    const p = decodeDammV2(account(1112, 'f19a6d0411b16dbc', [[168, 'key', MINT], [200, 'key', WSOL], [360, 'u128', 77204030648946059149773277345594n], [456, 'u128', 980428511882394829n]]))!;
    const r = sqrtReserves(p.liquidity, p.sqrtPrice)!;
    expect(Number(r.x) / 1e6).toBeCloseTo(78_745_191, -2);
    expect(Number(r.y) / 1e9).toBeCloseTo(222.44, 1);
    expect(Number(r.y) / 1e9 / (Number(r.x) / 1e6)).toBeCloseTo(2.8248e-6, 9); // DexScreener 2.824e-6
  });

  it('Raydium LaunchLab: constant product on virtual minus real tokens, virtual plus real SOL', () => {
    const p = decodeLaunchLab(account(429, 'f7ede3f5d7c3de46', [
      [18, 'u8', 6], [19, 'u8', 9], [37, 'u64', 1032142857144591n], [45, 'u64', 18214285714n], [53, 'u64', 641353106386068n], [61, 'u64', 29892771921n],
      [205, 'key', MINT], [237, 'key', WSOL],
    ]))!;
    expect(p.trading).toBe(true);
    expect(Number(p.x) / 1e6).toBeCloseTo(390_789_751, -1);
    expect(Number(p.y) / 1e9).toBeCloseTo(48.107, 2);
    expect(Number(p.y) / 1e9 / (Number(p.x) / 1e6)).toBeCloseTo(1.23102e-7, 11);
  });
});

describe('BSC / RH launchpad curves', () => {
  it('four.meme: virtual reserves from K and T match its last price', () => {
    const token = '0x79da8e49da3c4068c633404947e56c7151ed4444';
    const w = [BigInt(token), 0n, 0n, 10n ** 27n, 8n * 10n ** 26n, 18425000000000000000n, 0n, 19725216320725737000000000n,
      16763762348067652003n, 78562700696n, 6776693562608219175575506662n, 293697819060451764397260273n, 0n];
    const c = fourMemeCurve(w, token)!;
    expect(c.quote).toBeNull();
    const price = Number(c.quoteReserve) / Number(c.tokenReserve);
    expect(price).toBeCloseTo(78562700696 / 1e18, 12); // lastPrice
    expect(fourMemeCurve(w, '0x2e927bae4958cca35063e23a197750ba61137777')).toBeNull(); // not this coin
  });

  it('flap.sh: Q = reserve + r, X = 1B + h − circulating, matching the portal price', () => {
    const w = [1n, 9077946290694067427n, 660379527205051024692247347n, 34070749214n, 5n, 6140000000000000000n,
      107036752000000000000000000n, 6797205657280000000000000000n, 8n * 10n ** 26n, 0n];
    const c = flapCurve(w)!;
    expect(c.status).toBe(1);
    expect(Number(c.quoteReserve) / Number(c.tokenReserve)).toBeCloseTo(34070749214 / 1e18, 12);
    expect(flapCurve([3n, ...w.slice(1)])).toBeNull(); // killed
  });

  it('Uniswap v4: price and virtual reserves of the active range (token as currency1, native ETH as currency0)', () => {
    const token = '0x666a2ac81cd89e30a7dd980bc8f077c3f83ae6f6';
    const c = v4Reserves(747848299030543428786048498154675n, 41100000000000000000000n, '0x0000000000000000000000000000000000000000', token, token)!;
    expect(c.quote).toBeNull();
    expect(Number(c.quoteReserve) / Number(c.tokenReserve)).toBeCloseTo(1.1224e-8, 11); // DexScreener 1.122e-8
    expect(Number(c.quoteReserve) / 1e18).toBeCloseTo(4.35, 1);
  });
});

describe('fourMemeGraduated', () => {
  // ANON (18 Dec 2026): quoted in ZEC, every curve token sold (offers 0), status 3; trades in a PancakeSwap v2 pool
  const ANON = '0xa1496185ccd9618b35531f48a205488a5683ffff';
  const ZEC = '0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb';
  const record = [BigInt(ANON), BigInt(ZEC), 1511160877399092171383996n, 10n ** 27n, 8n * 10n ** 26n, 12543000000000000000n, 0n, 0n,
    12542999999399999995n, 61460699997n, 4613300806684931505142864515n, 273972602739726027397260273n, 3n];

  it('names the quote token of a finished curve, and reads it as no longer a curve', () => {
    expect(fourMemeGraduated(record, ANON)).toBe(ZEC);
    expect(fourMemeCurve(record, ANON)).toBeNull();
  });
  it('is undefined while on the curve or for another coin, and null (BNB) for a BNB-quoted one', () => {
    const onCurve = [...record.slice(0, 7), 5n, ...record.slice(8, 12), 0n];
    expect(fourMemeGraduated(onCurve, ANON)).toBeUndefined();
    expect(fourMemeGraduated(record, ZEC)).toBeUndefined();
    expect(fourMemeGraduated([record[0], 0n, ...record.slice(2)], ANON)).toBeNull();
  });
});
