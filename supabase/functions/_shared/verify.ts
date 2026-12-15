// record-trade: checks a trade the extension filled against the server's own market data before it is recorded.
// The extension's market cap is only accepted when the server's own reading agrees with it (docs/00-decisions.md).
import { PUMP_PROGRAM, decodePumpCurve, decodePumpSwapPool, fromBase64, pumpCurveAddress, pumpSwapReserves } from './solana.ts';

export type SyncChain = 'solana' | 'bsc' | 'robinhood';

/** One filled trade as the extension sends it. Native amounts are in the chain's coin (SOL, BNB, ETH). */
export type SyncTrade = {
  key: string;
  chain: SyncChain;
  address: string;
  side: 'buy' | 'sell';
  /** buy: coin spent, fees included; sell: coin received, after fees */
  native: number;
  /** tokens bought or sold */
  qty: number;
  /** fees paid, in the chain's coin */
  fee: number;
  /** market cap (USD) the fill was made at */
  mcapUsd: number;
  /** when it filled (ms since epoch) */
  at: number;
  /** Solana: the PumpSwap pool the extension priced it from; read on chain and checked, never trusted as is */
  pool?: string;
  symbol: string;
  name: string;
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
  if (!pos(b.native) || !pos(b.qty) || !pos(b.mcapUsd) || !pos(b.at)) return { error: 'bad_amounts' };
  if (typeof b.fee !== 'number' || !(b.fee >= 0) || b.fee > b.native! + 1) return { error: 'bad_fee' };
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
    at: b.at!,
    pool: b.pool ?? undefined,
    symbol: String(b.symbol ?? '').slice(0, 32), // shown on profiles as plain text
    name: String(b.name ?? '').slice(0, 64),
  };
}

/** Trades are checked against the market as it is now, so they must arrive straight after the fill. */
export const MAX_AGE_MS = 90_000;
/** Market cap agreement: memecoins move within the second or two between the fill and the check. */
export const MCAP_TOLERANCE = 0.15;
/** The price implied by coin paid / tokens received also carries fees and price impact. */
export const PRICE_TOLERANCE = 0.3;

export type ServerMarket = { mcapUsd: number; priceUsd: number; nativeUsd: number; source: string };

const within = (a: number, b: number, tol: number) => Math.abs(Math.log(a / b)) <= Math.log(1 + tol);

/** Why a trade is refused, or null when the server's own reading confirms it. */
export function checkTrade(t: SyncTrade, m: ServerMarket | null, now = Date.now()): string | null {
  if (now - t.at > MAX_AGE_MS || t.at - now > 10_000) return 'stale';
  if (!m || !(m.mcapUsd > 0)) return 'no_server_price';
  if (!within(t.mcapUsd, m.mcapUsd, MCAP_TOLERANCE)) return 'mcap_mismatch';
  if (m.priceUsd > 0 && m.nativeUsd > 0 && !within((t.native * m.nativeUsd) / t.qty, m.priceUsd, PRICE_TOLERANCE)) {
    return 'amount_mismatch';
  }
  return null;
}

/** 1e9 units of the chain's coin (lamports on SOL, nano-BNB, nano-ETH): see the extension_sync migration. */
export const toUnits = (native: number) => BigInt(Math.round(native * 1e9));
/** Token amounts in atoms with the token's stored decimals (9 when the server hasn't recorded any). */
export const toAtoms = (qty: number, decimals: number) => BigInt(Math.round(qty * 10 ** decimals));

// ── the server's own market reading ─────────────────────────────────────────

const NETWORK: Record<SyncChain, { ds: string; gt: string; wrapped: string }> = {
  solana: { ds: 'solana', gt: 'solana', wrapped: 'So11111111111111111111111111111111111111112' },
  bsc: { ds: 'bsc', gt: 'bsc', wrapped: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c' },
  robinhood: { ds: 'robinhood', gt: 'robinhood', wrapped: '0x0bd7d308f8e1639fab988df18a8011f41eacad73' },
};
const STABLES = /^(USDC|USDT|USD1|USDG|FDUSD|DAI|USDC\.E|BUSD)$/i;
const SOLANA_RPC = 'https://solana-rpc.publicnode.com';

async function getJson(url: string, init?: RequestInit): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(5000), headers: { accept: 'application/json', ...init?.headers } });
  if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}`);
  return r.json();
}
const same = (chain: SyncChain, a: string, b: string) => (chain === 'solana' ? a === b : a.toLowerCase() === b.toLowerCase());
const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

async function nativeUsd(chain: SyncChain): Promise<number> {
  const pairs = await getJson(`https://api.dexscreener.com/tokens/v1/${NETWORK[chain].ds}/${NETWORK[chain].wrapped}`);
  const best = (Array.isArray(pairs) ? pairs : [])
    .filter((p: any) => same(chain, p.baseToken?.address ?? '', NETWORK[chain].wrapped) && STABLES.test(p.quoteToken?.symbol ?? ''))
    .sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
  return n(best?.priceUsd);
}

async function solanaRpc(method: string, params: unknown[]): Promise<any> {
  const d = await getJson(SOLANA_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return d?.result;
}

/** A pump.fun coin still on its bonding curve, read from the chain: exact and live (the extension streams the same). */
async function pumpCurveMarket(address: string, nUsd: number): Promise<ServerMarket | null> {
  const v = (await solanaRpc('getAccountInfo', [await pumpCurveAddress(address), { encoding: 'base64' }]))?.value;
  if (v?.owner !== PUMP_PROGRAM) return null;
  const r = decodePumpCurve(fromBase64(v.data?.[0] ?? ''));
  if (!r) return null; // graduated: its liquidity is on PumpSwap now
  const priceUsd = (r.solReserve / r.tokenReserve) * nUsd;
  return { mcapUsd: priceUsd * 1e9, priceUsd, nativeUsd: nUsd, source: 'pump-curve' }; // every pump.fun coin mints 1B
}

/** Least SOL a pool named by the extension must hold: a tiny pool's price is too easy to push around. */
const MIN_POOL_SOL = 5;

/** A PumpSwap pool's reserves read from the chain (virtual quote included), priced against SOL. */
async function pumpSwapMarket(pool: string, address: string, nUsd: number, supply: number): Promise<ServerMarket | null> {
  const p = decodePumpSwapPool(fromBase64((await solanaRpc('getAccountInfo', [pool, { encoding: 'base64' }]))?.value?.data?.[0] ?? ''));
  if (!p || (p.baseMint !== address && p.quoteMint !== address)) return null;
  const vaults = (await solanaRpc('getMultipleAccounts', [[p.baseVault, p.quoteVault], { encoding: 'jsonParsed' }]))?.value;
  const amount = (v: any) => {
    const t = v?.data?.parsed?.info?.tokenAmount;
    return t?.amount != null ? { raw: BigInt(t.amount), decimals: Number(t.decimals) } : null;
  };
  const base = amount(vaults?.[0]);
  const quote = amount(vaults?.[1]);
  const r = base && quote ? pumpSwapReserves(p, base, quote, NETWORK.solana.wrapped) : null;
  if (!r || r.solReserve < MIN_POOL_SOL) return null;
  const priceUsd = (r.solReserve / r.tokenReserve) * nUsd;
  return { mcapUsd: priceUsd * supply, priceUsd, nativeUsd: nUsd, source: 'pumpswap' };
}

/**
 * The server's own reading of a coin, freshest first: on Solana the pump.fun curve, then a PumpSwap pool, read from
 * the chain (what the extension streams, so fast-moving new coins agree); then DexScreener (its price checked against
 * its reserves, like the extension); then GeckoTerminal.
 */
export async function serverMarket(chain: SyncChain, address: string, pool?: string): Promise<ServerMarket | null> {
  const nUsd = await nativeUsd(chain).catch(() => 0);
  if (chain === 'solana' && nUsd > 0) {
    const curve = await pumpCurveMarket(address, nUsd).catch(() => null);
    if (curve) return curve;
  }
  const pairs = await getJson(`https://api.dexscreener.com/tokens/v1/${NETWORK[chain].ds}/${address}`).catch(() => []);
  const mine = (Array.isArray(pairs) ? pairs : []).filter((p: any) => same(chain, p.baseToken?.address ?? '', address));
  if (chain === 'solana' && nUsd > 0) {
    const ps = mine.filter((p: any) => p.dexId === 'pumpswap').sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
    // supply from any listed pair: fdv / price holds even when DexScreener's decimals are off (both scale together)
    const any = ps ?? mine.find((p: any) => n(p.fdv) > 0 && n(p.priceUsd) > 0);
    const supply = any ? n(any.fdv) / n(any.priceUsd) : 1e9;
    // DexScreener's PumpSwap pair, else the pool the extension priced from (often not listed after a migration)
    for (const addr of [ps?.pairAddress, pool].filter((a, i, all): a is string => !!a && all.indexOf(a) === i)) {
      const live = await pumpSwapMarket(addr, address, nUsd, supply).catch(() => null);
      if (live) return live;
    }
  }
  // a pool with no liquidity (an emptied launch curve, like the extension skips) says nothing about today's price
  const best = mine.filter((p: any) => n(p.marketCap ?? p.fdv) > 0 && n(p.liquidity?.usd) > 0).sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
  if (best) {
    // DexScreener's price and market cap are sometimes off by a decimals factor while its reserves are right
    const solQuote = same(chain, best.quoteToken?.address ?? '', NETWORK[chain].wrapped);
    const poolPrice = n(best.liquidity?.quote) / n(best.liquidity?.base);
    const dsPrice = n(best.priceNative);
    const fix = solQuote && poolPrice > 0 && dsPrice > 0 && Math.abs(Math.log(poolPrice / dsPrice)) > Math.log(2) ? poolPrice / dsPrice : 1;
    return { mcapUsd: n(best.marketCap ?? best.fdv) * fix, priceUsd: n(best.priceUsd) * fix, nativeUsd: nUsd, source: 'dexscreener' };
  }
  const gt = await getJson(`https://api.geckoterminal.com/api/v2/networks/${NETWORK[chain].gt}/tokens/${address}`).catch(() => null);
  const a = gt?.data?.attributes;
  const gtMcap = n(a?.market_cap_usd) || n(a?.fdv_usd);
  return gtMcap > 0 ? { mcapUsd: gtMcap, priceUsd: n(a?.price_usd), nativeUsd: nUsd, source: 'geckoterminal' } : null;
}
