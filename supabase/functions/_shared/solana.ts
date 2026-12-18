// Solana helpers shared by the extension (apps/extension/src/pools.ts re-exports them) and the Edge Functions:
// base58, program addresses (pump.fun bonding curves) and the bonding-curve decoder. Pure: no I/O, no imports.

export type Reserves = { solReserve: number; tokenReserve: number };

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = '';
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = '1' + s;
  }
  return s;
}

export function fromBase58(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error('bad base58');
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  for (; n > 0n; n >>= 8n) bytes.unshift(Number(n & 255n));
  for (const c of s) {
    if (c !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

// ed25519 field maths, only to tell whether 32 bytes are a curve point (program addresses must not be)
const P = 2n ** 255n - 19n;
const mod = (a: bigint) => ((a % P) + P) % P;
function pow(b: bigint, e: bigint): bigint {
  let r = 1n;
  for (b = mod(b); e > 0n; e >>= 1n, b = mod(b * b)) if (e & 1n) r = mod(r * b);
  return r;
}
const D = mod(-121665n * pow(121666n, P - 2n));

/** Same test as Solana's: the bytes decompress to an ed25519 point iff x² = (y²−1)/(dy²+1) has a root. */
export function isOnCurve(bytes: Uint8Array): boolean {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
  const y2 = mod(y * y);
  const x2 = mod((y2 - 1n) * pow(D * y2 + 1n, P - 2n));
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}

/** Solana findProgramAddress: the first bump from 255 down whose hash is off the curve. */
export async function programAddress(seeds: Uint8Array[], program: string): Promise<string> {
  const tail = [fromBase58(program), new TextEncoder().encode('ProgramDerivedAddress')];
  for (let bump = 255; bump >= 0; bump--) {
    const parts = [...seeds, Uint8Array.of(bump), ...tail];
    const buf = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((o, p) => (buf.set(p, o), o + p.length), 0);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
    if (!isOnCurve(hash)) return base58(hash);
  }
  throw new Error('no program address');
}

export const PUMP_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
/** A pump.fun coin's bonding curve account. */
export const pumpCurveAddress = (mint: string) =>
  programAddress([new TextEncoder().encode('bonding-curve'), fromBase58(mint)], PUMP_PROGRAM);

export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const u64 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getBigUint64(o, true);

/**
 * The token a pump.fun curve is priced in: null for SOL (32 zero bytes at @83 on SOL curves), else its mint. Seen:
 * a curve priced in NVDAx (tokenized Nvidia stock, 8 decimals); decodePumpCurve's SOL reading is wrong for those.
 */
export function pumpCurveQuote(data: Uint8Array): string | null {
  if (data.length < 115) return null;
  const q = data.subarray(83, 115);
  return q.some((b) => b !== 0) ? base58(q) : null;
}

/** pump.fun bonding curve: reserves in SOL and tokens (pump tokens have 6 decimals), or null once it has graduated. */
export function decodePumpCurve(data: Uint8Array): Reserves | null {
  if (data.length < 49 || data[48] !== 0) return null; // complete: liquidity moved to PumpSwap
  const tokens = Number(u64(data, 8)) / 1e6;
  const sol = Number(u64(data, 16)) / 1e9;
  return tokens > 0 && sol > 0 ? { solReserve: sol, tokenReserve: tokens } : null;
}

const key = (b: Uint8Array, o: number) => base58(b.subarray(o, o + 32));

// PumpSwap pool (program pAMM…EA): base mint @43, quote mint @75, base vault @139, quote vault @171, and a virtual
// quote reserve u64 @245 that is added to the quote vault (without it the price is ~30% off real trades).
export type PumpSwapPool = { baseMint: string; quoteMint: string; baseVault: string; quoteVault: string; virtualQuote: bigint };

export function decodePumpSwapPool(data: Uint8Array): PumpSwapPool | null {
  if (data.length < 203) return null;
  return {
    baseMint: key(data, 43),
    quoteMint: key(data, 75),
    baseVault: key(data, 139),
    quoteVault: key(data, 171),
    virtualQuote: data.length >= 253 ? u64(data, 245) : 0n,
  };
}

export type VaultAmount = { raw: bigint; decimals: number };

/** PumpSwap reserves with the virtual quote added, oriented so the native coin (WSOL) is solReserve. */
export function pumpSwapReserves(pool: PumpSwapPool, base: VaultAmount, quote: VaultAmount, wsol: string): Reserves | null {
  // the virtual SOL reserve (@245) belongs to pools quoted in WSOL (measured on pump.fun migrations); a pool with SOL as
  // its base holds something else there (seen: ~2^64, which priced a coin 200,000x too low)
  const virtual = pool.quoteMint === wsol && pool.virtualQuote < 1n << 63n ? pool.virtualQuote : 0n;
  const quoteTotal = quote.raw + virtual;
  const b = Number(base.raw) / 10 ** base.decimals;
  const q = Number(quoteTotal) / 10 ** quote.decimals;
  if (!(b > 0 && q > 0)) return null;
  if (pool.quoteMint === wsol) return { solReserve: q, tokenReserve: b };
  if (pool.baseMint === wsol) return { solReserve: b, tokenReserve: q };
  return null; // paired with a stablecoin or another token: not streamed
}

// ── Launchpad and DEX pools beyond pump.fun (layouts read off live accounts, 18 Dec 2026; offsets include the 8-byte
// discriminator, little-endian) ─────────────────────────────────────────────────────────────────────────────────────

export const u128 = (b: Uint8Array, o: number) => u64(b, o) + (u64(b, o + 8) << 64n);
const hex8 = (b: Uint8Array) => Array.from(b.subarray(0, 8), (x) => x.toString(16).padStart(2, '0')).join('');

export const PUMPSWAP_PROGRAM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const DBC_PROGRAM = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN';
export const DAMM_V2_PROGRAM = 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG';
export const LAUNCHLAB_PROGRAM = 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj';
export const CPMM_PROGRAM = 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C';

/** Virtual reserves of a concentrated-liquidity range at a Q64.64 sqrt price (raw units): x = L / √P, y = L·√P / 2^128. */
export function sqrtReserves(liquidity: bigint, sqrtPrice: bigint): { x: bigint; y: bigint } | null {
  if (liquidity <= 0n || sqrtPrice <= 0n) return null;
  return { x: liquidity / sqrtPrice, y: (liquidity * sqrtPrice) >> 128n };
}

/** Meteora Dynamic Bonding Curve pool (bags, believe and other launchpads). 424 bytes. */
export type DbcPool = { config: string; baseMint: string; sqrtPrice: bigint; quoteReserve: bigint; migrated: boolean };
export function decodeDbcPool(d: Uint8Array): DbcPool | null {
  if (d.length < 309 || hex8(d) !== 'd5e005d16245775c') return null;
  return { config: key(d, 72), baseMint: key(d, 136), quoteReserve: u64(d, 240), sqrtPrice: u128(d, 280), migrated: d[305] !== 0 };
}

/** Its config: quote mint, migration target and the curve segments (sqrt price ceiling + liquidity each). */
export type DbcConfig = { quoteMint: string; migrationFeeOption: number; migrationQuoteThreshold: bigint; curve: { sqrtPrice: bigint; liquidity: bigint }[] };
export function decodeDbcConfig(d: Uint8Array): DbcConfig | null {
  if (d.length < 408 + 32 || hex8(d) !== '1a6c0e7b74e6812b') return null;
  const curve: DbcConfig['curve'] = [];
  for (let o = 408; o + 32 <= d.length && curve.length < 20; o += 32) {
    const sqrtPrice = u128(d, o);
    if (sqrtPrice === 0n) break;
    curve.push({ sqrtPrice, liquidity: u128(d, o + 16) });
  }
  return { quoteMint: key(d, 8), migrationFeeOption: d[243], migrationQuoteThreshold: u64(d, 264), curve };
}

/** The curve segment the pool's price sits in, as constant-product virtual reserves (raw base, raw quote). */
export function dbcReserves(pool: DbcPool, config: DbcConfig): { x: bigint; y: bigint } | null {
  const seg = config.curve.find((s) => pool.sqrtPrice < s.sqrtPrice);
  return seg ? sqrtReserves(seg.liquidity, pool.sqrtPrice) : null;
}

/** DAMM v2 pool configs a DBC coin migrates into, by the DBC config's migration_fee_option (Meteora's SDK). */
export const DAMM_V2_CONFIGS = [
  '7F6dnUcRuyM2TwR8myT1dYypFXpPSxqwKNSFNkxyNESd', '2nHK1kju6XjphBLbNxpM5XRGFj7p9U8vvNzyZiha1z6k',
  'Hv8Lmzmnju6m7kcokVKvwqz7QPmdX9XfKjJsXz8RXcjp', '2c4cYd4reUYVRAB9kUUkrq55VPyy2FNQ3FDL4o12JXmq',
  'AkmQWebAwFvWk55wBoCr5D62C6VVDTzi84NJuD9H7cFD', 'DbCRBj8McvPYHJG1ukj8RE15h2dCNUdTAESG49XpQ44u',
  'A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck',
];

/** Pools keyed by two mints put the larger (byte-wise) first. */
export function mintsDescending(a: string, b: string): [Uint8Array, Uint8Array] {
  const x = padKey(fromBase58(a));
  const y = padKey(fromBase58(b));
  for (let i = 0; i < 32; i++) if (x[i] !== y[i]) return x[i] > y[i] ? [x, y] : [y, x];
  return [x, y];
}
const padKey = (k: Uint8Array) => (k.length === 32 ? k : Uint8Array.from([...new Uint8Array(32 - k.length), ...k]));

/** Meteora DAMM v2 pool (where DBC coins graduate). 1112 bytes. */
export type DammV2Pool = { mintA: string; mintB: string; liquidity: bigint; sqrtPrice: bigint };
export function decodeDammV2(d: Uint8Array): DammV2Pool | null {
  if (d.length < 472 || hex8(d) !== 'f19a6d0411b16dbc') return null;
  return { mintA: key(d, 168), mintB: key(d, 200), liquidity: u128(d, 360), sqrtPrice: u128(d, 456) };
}

/** Raydium LaunchLab curve (bonk.fun). 429 bytes. Constant product on X = virtualA − realA, Y = virtualB + realB. */
export type LaunchLabPool = { trading: boolean; mintA: string; mintB: string; x: bigint; y: bigint; decimalsA: number; decimalsB: number };
export function decodeLaunchLab(d: Uint8Array): LaunchLabPool | null {
  if (d.length !== 429 || hex8(d) !== 'f7ede3f5d7c3de46') return null;
  return {
    trading: d[17] === 0, decimalsA: d[18], decimalsB: d[19],
    x: u64(d, 37) - u64(d, 53), y: u64(d, 45) + u64(d, 61), mintA: key(d, 205), mintB: key(d, 237),
  };
}

/** Raydium CPMM pool (LaunchLab graduates). 637 bytes; reserves = vault balance − protocol, fund and creator fees. */
export type CpmmPool = { vault0: string; vault1: string; mint0: string; mint1: string; decimals0: number; decimals1: number; fees0: bigint; fees1: bigint };
export function decodeCpmm(d: Uint8Array): CpmmPool | null {
  if (d.length !== 637 || hex8(d) !== 'f7ede3f5d7c3de46') return null;
  return {
    vault0: key(d, 72), vault1: key(d, 104), mint0: key(d, 168), mint1: key(d, 200), decimals0: d[331], decimals1: d[332],
    fees0: u64(d, 341) + u64(d, 357) + u64(d, 397), fees1: u64(d, 349) + u64(d, 365) + u64(d, 405),
  };
}
