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

/** pump.fun bonding curve: reserves in SOL and tokens (pump tokens have 6 decimals), or null once it has graduated. */
export function decodePumpCurve(data: Uint8Array): Reserves | null {
  if (data.length < 49 || data[48] !== 0) return null; // complete: liquidity moved to PumpSwap
  const tokens = Number(u64(data, 8)) / 1e6;
  const sol = Number(u64(data, 16)) / 1e9;
  return tokens > 0 && sol > 0 ? { solReserve: sol, tokenReserve: tokens } : null;
}
