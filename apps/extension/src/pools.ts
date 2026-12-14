// Pure decoders for on-chain pool state (no I/O; tested in pools.test.ts). Layouts were read off live accounts:
// - pump.fun bonding curve (program 6EF8…F6P): u64 virtual token reserves @8, virtual SOL reserves @16, complete @48
// - PumpSwap pool (program pAMM…EA): base mint @43, quote mint @75, base vault @139, quote vault @171, and a
//   virtual quote reserve u64 @245 that is added to the quote vault (without it the price is ~30% off real trades)
// - Uniswap/PancakeSwap v2 pair: getReserves() → reserve0, reserve1 (uint112 each, 32-byte words)
import type { Market, Tick } from './market.ts';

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

const u64 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getBigUint64(o, true);
const key = (b: Uint8Array, o: number) => base58(b.subarray(o, o + 32));

/** pump.fun bonding curve: reserves in SOL and tokens (pump tokens have 6 decimals), or null once it has graduated. */
export function decodePumpCurve(data: Uint8Array): Reserves | null {
  if (data.length < 49 || data[48] !== 0) return null; // complete: liquidity moved to PumpSwap
  const tokens = Number(u64(data, 8)) / 1e6;
  const sol = Number(u64(data, 16)) / 1e9;
  return tokens > 0 && sol > 0 ? { solReserve: sol, tokenReserve: tokens } : null;
}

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
  const quoteTotal = quote.raw + pool.virtualQuote;
  const b = Number(base.raw) / 10 ** base.decimals;
  const q = Number(quoteTotal) / 10 ** quote.decimals;
  if (!(b > 0 && q > 0)) return null;
  if (pool.quoteMint === wsol) return { solReserve: q, tokenReserve: b };
  if (pool.baseMint === wsol) return { solReserve: b, tokenReserve: q };
  return null; // paired with a stablecoin or another token: not streamed
}

/** Decodes a v2 getReserves() / Sync payload into the two reserves. */
export function decodeV2Reserves(hex: string): [bigint, bigint] | null {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (h.length < 128) return null;
  return [BigInt('0x' + h.slice(0, 64)), BigInt('0x' + h.slice(64, 128))];
}

/** Decodes an ABI-encoded address or uint returned by eth_call. */
export const decodeAddress = (hex: string) => ('0x' + hex.slice(-40)).toLowerCase();
export const decodeUint = (hex: string) => Number(BigInt(hex));

/**
 * A live tick from exact reserves. Market cap = price × supply, with supply taken from the API market
 * (mcap ÷ price), which doesn't change between trades.
 */
export function tickFromReserves(r: Reserves, api: Pick<Market, 'priceUsd' | 'nativeUsd' | 'context'>, now = Date.now()): Tick | null {
  const mcap = api.context.mcap_usd ?? 0;
  if (!(api.priceUsd > 0) || !(mcap > 0) || !(api.nativeUsd > 0)) return null;
  const priceUsd = (r.solReserve / r.tokenReserve) * api.nativeUsd;
  if (!(priceUsd > 0)) return null;
  return { mcapUsd: priceUsd * (mcap / api.priceUsd), priceUsd, ts: now, source: 'chain', pool: r };
}
