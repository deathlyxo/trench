// record-trade: checks a trade the extension filled against the server's own market data before it is recorded.
// The extension's market cap is only accepted when the server's own reading agrees with it (docs/00-decisions.md).
import { readPrice } from './price.ts';

export type SyncChain = 'solana' | 'bsc' | 'robinhood';

/** One filled trade as the extension sends it. Native amounts are in the chain's coin (SOL, BNB, ETH). */
export type SyncTrade = {
  key: string;
  chain: SyncChain;
  address: string;
  side: 'buy' | 'sell';
  /** buy: coin spent, fees included; sell: coin received, after fees (below 0 when a drained pool returned less than
   * the fees) */
  native: number;
  /** tokens bought or sold */
  qty: number;
  /** fees paid, in the chain's coin */
  fee: number;
  /** market cap (USD) when the fill was made (before its own price impact); 0 for a drained (rugged) pool. Checked
   * against the server's reading. */
  mcapUsd: number;
  /** market cap (USD) the fill actually executed at (impact and coin tax in): shown on the profile. Older extensions
   * don't send it: then mcapUsd. */
  fillMcapUsd?: number;
  /** when it filled (ms since epoch) */
  at: number;
  /** Solana: the PumpSwap pool the extension priced it from; read on chain and checked, never trusted as is */
  pool?: string;
  symbol: string;
  name: string;
  /** the coin's picture as the extension shows it (https only); kept on the token for the site */
  image?: string;
};

const ADDRESS: Record<SyncChain, RegExp> = {
  solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  bsc: /^0x[0-9a-fA-F]{40}$/,
  robinhood: /^0x[0-9a-fA-F]{40}$/,
};
const pos = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function parseSync(body: unknown): SyncTrade | { error: string } {
  const b = body as Partial<SyncTrade> | null;
  if (!b || typeof b !== 'object') return { error: 'bad_body' };
  if (typeof b.key !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(b.key)) return { error: 'bad_key' };
  if (b.chain !== 'solana' && b.chain !== 'bsc' && b.chain !== 'robinhood') return { error: 'unsupported_chain' };
  if (typeof b.address !== 'string' || !ADDRESS[b.chain].test(b.address)) return { error: 'bad_address' };
  if (b.side !== 'buy' && b.side !== 'sell') return { error: 'bad_side' };
  if (typeof b.fee !== 'number' || !Number.isFinite(b.fee) || !(b.fee >= 0)) return { error: 'bad_fee' };
  // a sell can return less than its fees (a drained pool), never less than minus the fees
  const native = b.side === 'buy' ? pos(b.native) : typeof b.native === 'number' && Number.isFinite(b.native) && b.native >= -b.fee;
  const mcap = typeof b.mcapUsd === 'number' && Number.isFinite(b.mcapUsd) && b.mcapUsd >= 0;
  if (!native || !pos(b.qty) || !mcap || !pos(b.at)) return { error: 'bad_amounts' };
  if (b.side === 'buy' && b.fee > b.native! + 1) return { error: 'bad_fee' };
  if (b.pool != null && (b.chain !== 'solana' || typeof b.pool !== 'string' || !ADDRESS.solana.test(b.pool))) return { error: 'bad_pool' };
  return {
    key: b.key,
    chain: b.chain,
    address: b.chain === 'solana' ? b.address : b.address.toLowerCase(),
    side: b.side,
    native: b.native!,
    qty: b.qty!,
    fee: b.fee,
    mcapUsd: b.mcapUsd!,
    fillMcapUsd: typeof b.fillMcapUsd === 'number' && Number.isFinite(b.fillMcapUsd) && b.fillMcapUsd >= 0 ? b.fillMcapUsd : undefined,
    at: b.at!,
    pool: b.pool ?? undefined,
    symbol: String(b.symbol ?? '').slice(0, 32), // shown on profiles as plain text
    name: String(b.name ?? '').slice(0, 64),
    image: typeof b.image === 'string' && /^https:\/\/[^\s"'<>]+$/.test(b.image) && b.image.length <= 500 ? b.image : undefined,
  };
}

/** Trades are checked against the market as it is now, so they must arrive straight after the fill. */
export const MAX_AGE_MS = 90_000;
/** Market cap agreement: memecoins move within the second or two between the fill and the check. */
export const MCAP_TOLERANCE = 0.15;
/** The price implied by coin paid / tokens received also carries fees and price impact. */
export const PRICE_TOLERANCE = 0.3;

export type ServerMarket = { mcapUsd: number; priceUsd: number; nativeUsd: number; source: string; drained?: boolean };

const within = (a: number, b: number, tol: number) => Math.abs(Math.log(a / b)) <= Math.log(1 + tol);

/** Why a trade is refused, or null when the server's own reading confirms it. */
export function checkTrade(t: SyncTrade, m: ServerMarket | null, now = Date.now()): string | null {
  if (now - t.at > MAX_AGE_MS || t.at - now > 10_000) return 'stale';
  // a drained pool has no market cap: the extension records 0 there, and only there
  if (m?.drained || t.mcapUsd === 0) return m?.drained && t.mcapUsd === 0 ? null : 'mcap_mismatch';
  if (!m || !(m.mcapUsd > 0)) return 'no_server_price';
  if (!within(t.mcapUsd, m.mcapUsd, MCAP_TOLERANCE)) return 'mcap_mismatch';
  if (t.native > 0 && m.priceUsd > 0 && m.nativeUsd > 0 && !within((t.native * m.nativeUsd) / t.qty, m.priceUsd, PRICE_TOLERANCE)) {
    return 'amount_mismatch';
  }
  return null;
}

/** 1e9 units of the chain's coin (lamports on SOL, nano-BNB, nano-ETH): see the extension_sync migration. */
export const toUnits = (native: number) => BigInt(Math.round(native * 1e9));
/** Token amounts in atoms with the token's stored decimals (9 when the server hasn't recorded any). */
export const toAtoms = (qty: number, decimals: number) => BigInt(Math.round(qty * 10 ** decimals));

// ── the server's own market reading: the same reader the extension uses (price.ts) ──────────────────────

/** Fresh reading of a coin. `pool`: the PumpSwap pool the extension priced from, read on chain and checked. */
export async function serverMarket(chain: SyncChain, address: string, pool?: string): Promise<ServerMarket | null> {
  const r = await readPrice(chain, address, { pool });
  return r ? { mcapUsd: r.mcapUsd, priceUsd: r.priceUsd, nativeUsd: r.nativeUsd, source: r.source, drained: r.drained } : null;
}
