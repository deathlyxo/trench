// Live market data for Solana, BNB Chain and Robinhood Chain from free APIs (display + local fills).
// DexScreener first (fast, ~300 req/min); GeckoTerminal as a fallback for pools DexScreener has no reserves for.
import { EVM_CHAINS, type Chain, type PageToken } from '@trench/shared';
import type { MarketContext } from '../../../supabase/functions/_shared/market.ts';
import { CHAINS, normAddress } from './chains.ts';
import { PUMP_PROGRAM, decodePumpCurve, fromBase64, pumpCurveAddress } from './pools.ts';
import { pumpCurveQuote } from '../../../supabase/functions/_shared/solana.ts';
import { tokenNames } from '../../../supabase/functions/_shared/images.ts';
import { knownPools, nativeUsd as sharedNativeUsd, readPrice as sharedReadPrice, type KnownPool, type Reading } from '../../../supabase/functions/_shared/price.ts';

export type Market = {
  chain: Chain;
  /** token address, canonical form */
  address: string;
  symbol: string;
  name: string;
  image: string;
  /** reserves to simulate against, in native coin (solReserve: the name fill.ts uses) and tokens */
  pool: { solReserve: number; tokenReserve: number; taxBps?: number };
  priceUsd: number;
  nativeUsd: number;
  /** true when reserves are estimated (bonding curve or fallback source), not read from the pool */
  estimated: boolean;
  source: 'dexscreener' | 'geckoterminal' | 'chain';
  context: MarketContext;
  /** when the price was last updated (API fetch or live chart tick) */
  updatedAt: number;
  /** the pool was emptied (rugged): no price or market cap (0 / null), but fills still sell into what is left */
  drained?: boolean;
  /** set when the price comes from a live feed rather than the API: the chain itself, or the site's chart */
  live?: 'chain' | 'chart';
  /** DexScreener pool labels (e.g. v2, v3), used to pick how to stream the pool */
  labels: string[];
};

type DexPair = {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  baseToken?: { address?: string; symbol?: string; name?: string };
  quoteToken?: { address?: string; symbol?: string };
  priceUsd?: string;
  priceNative?: string;
  liquidity?: { usd?: number; base?: number; quote?: number };
  marketCap?: number;
  fdv?: number;
  pairCreatedAt?: number;
  priceChange?: { m5?: number; h1?: number };
  txns?: { m5?: { buys?: number; sells?: number } };
  volume?: { h1?: number };
  info?: { imageUrl?: string };
  labels?: string[];
};

// Pump.fun bonding curve (same constants as supabase/functions/_shared/market.ts).
const PUMP_K = 30 * 1_073_000_000;
const PUMP_VIRTUAL_SOL = 30;
const STABLES = /^(USDC|USDT|USD1|USDG|FDUSD|DAI|USDC\.E|BUSD)$/i;

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const text = (v: unknown, max: number) => String(v ?? '').slice(0, max); // attacker-controlled: plain text only
const safeImage = (u: unknown) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : '');

const isNativeQuote = (chain: Chain, address: string | undefined) =>
  Boolean(address) && CHAINS[chain].nativeQuotes.includes(normAddress(chain, address!));

/**
 * Picks the deepest pool for `token` and turns it into native-denominated reserves.
 * Works for any quote token: a constant-product pool holds equal value on both sides,
 * so the native-equivalent reserve is the token reserve times the token's native price.
 */
export function marketFromPairs(chain: Chain, pairs: unknown, token: string, nativeUsdFallback: number | null, now = Date.now()): Market | null {
  if (!Array.isArray(pairs)) return null;
  const want = normAddress(chain, token);
  const candidates: { p: DexPair; solReserve: number; tokenReserve: number; nativeUsd: number; estimated: boolean; realReserves: boolean }[] = [];

  for (const p of pairs as DexPair[]) {
    if (!p?.baseToken?.address || normAddress(chain, p.baseToken.address) !== want) continue;
    const priceUsd = Number(p.priceUsd);
    if (!(priceUsd > 0)) continue;
    const nativeQuote = isNativeQuote(chain, p.quoteToken?.address);
    const nativeUsd = nativeQuote && Number(p.priceNative) > 0 ? priceUsd / Number(p.priceNative) : nativeUsdFallback ?? 0;
    if (!(nativeUsd > 0)) continue;
    const priceNative = priceUsd / nativeUsd;
    const base = Number(p.liquidity?.base);
    const quote = Number(p.liquidity?.quote);

    if (base > 0 && (quote > 0 || Number(p.liquidity?.usd) > 0)) {
      const solReserve = nativeQuote && quote > 0 ? quote : base * priceNative;
      candidates.push({ p, solReserve, tokenReserve: base, nativeUsd, estimated: false, realReserves: nativeQuote && quote > 0 });
    } else if (chain === 'solana' && p.dexId === 'pumpfun' && nativeQuote) {
      candidates.push({ p, solReserve: Math.sqrt(PUMP_K * priceNative), tokenReserve: Math.sqrt(PUMP_K / priceNative), nativeUsd, estimated: true, realReserves: false });
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.solReserve - a.solReserve);
  const best = candidates[0];
  const p = best.p;
  const onCurve = best.estimated;
  // DexScreener's price and market cap are sometimes off by a decimals factor (seen: a Meteora curve coin at $0.43
  // instead of ~$95K) while its reserves are right: when the pool's own price disagrees by over 2x, trust the reserves
  const poolPrice = best.solReserve / best.tokenReserve;
  const dsPrice = Number(p.priceUsd) / best.nativeUsd;
  const fix = best.realReserves && Math.abs(Math.log(poolPrice / dsPrice)) > Math.log(2) ? poolPrice / dsPrice : 1;
  return {
    chain,
    address: want,
    symbol: text(p.baseToken?.symbol, 32),
    name: text(p.baseToken?.name, 64),
    image: safeImage(p.info?.imageUrl),
    pool: { solReserve: best.solReserve, tokenReserve: best.tokenReserve },
    priceUsd: Number(p.priceUsd) * fix,
    nativeUsd: best.nativeUsd,
    estimated: onCurve,
    source: 'dexscreener',
    updatedAt: now,
    labels: Array.isArray(p.labels) ? p.labels.map((l) => text(l, 16)) : [],
    context: {
      mcap_usd: num(Number(p.marketCap ?? p.fdv) * fix),
      // real SOL on the curve, both sides; never negative (a coin below the curve's start price has ~no real SOL in it)
      liq_usd: onCurve ? num(Math.max(0, 2 * (best.solReserve - PUMP_VIRTUAL_SOL) * best.nativeUsd)) : num(p.liquidity?.usd),
      age_s: p.pairCreatedAt ? Math.max(0, Math.round((now - p.pairCreatedAt) / 1000)) : null,
      chg_m5_pct: num(p.priceChange?.m5),
      chg_h1_pct: num(p.priceChange?.h1),
      buys_m5: num(p.txns?.m5?.buys),
      sells_m5: num(p.txns?.m5?.sells),
      vol_h1_usd: num(p.volume?.h1),
      dex: text(p.dexId, 32),
      pair: text(p.pairAddress, 80),
    },
  };
}

type GtPool = {
  attributes?: {
    address?: string;
    reserve_in_usd?: string;
    base_token_price_usd?: string;
    base_token_price_native_currency?: string;
    market_cap_usd?: string | null;
    fdv_usd?: string;
    pool_created_at?: string;
    price_change_percentage?: { m5?: string; h1?: string };
    transactions?: { m5?: { buys?: number; sells?: number } };
    volume_usd?: { h1?: string; h24?: string };
  };
  relationships?: { base_token?: { data?: { id?: string } }; dex?: { data?: { id?: string } } };
};
type GtToken = { id?: string; attributes?: { name?: string; symbol?: string; image_url?: string } };

/** Fallback for pools DexScreener can't size (e.g. four.meme curves): a constant-product pool with GeckoTerminal's depth. */
export function marketFromGecko(chain: Chain, json: unknown, token: string, now = Date.now()): Market | null {
  const body = json as { data?: GtPool[]; included?: GtToken[] } | null;
  const want = normAddress(chain, token);
  const pools = (body?.data ?? []).filter((p) => {
    const id = p.relationships?.base_token?.data?.id ?? '';
    return normAddress(chain, id.slice(id.indexOf('_') + 1)) === want;
  });
  // the pool people trade on sets the price: GeckoTerminal's listed liquidity can be wildly wrong (seen: $0.000007 on
  // a PumpSwap pool with 1,000 trades in 5 minutes), so rank by 24 h volume, then liquidity
  const vol = (p: GtPool) => Number(p.attributes?.volume_usd?.h24) || 0;
  pools.sort((a, b) => vol(b) - vol(a) || Number(b.attributes?.reserve_in_usd) - Number(a.attributes?.reserve_in_usd));
  const a = pools[0]?.attributes;
  if (!a) return null;
  const priceUsd = Number(a.base_token_price_usd);
  const priceNative = Number(a.base_token_price_native_currency);
  const reserveUsd = Number(a.reserve_in_usd);
  if (!(priceUsd > 0 && priceNative > 0 && reserveUsd > 0)) return null;
  const nativeUsd = priceUsd / priceNative;
  const solReserve = reserveUsd / 2 / nativeUsd;
  const meta = body?.included?.find((t) => t.id === pools[0].relationships?.base_token?.data?.id)?.attributes;
  return {
    chain,
    address: want,
    symbol: text(meta?.symbol, 32),
    name: text(meta?.name, 64),
    image: meta?.image_url && meta.image_url !== 'missing.png' ? safeImage(meta.image_url) : '',
    pool: { solReserve, tokenReserve: solReserve / priceNative },
    priceUsd,
    nativeUsd,
    estimated: true,
    source: 'geckoterminal',
    updatedAt: now,
    labels: [],
    context: {
      mcap_usd: num(a.market_cap_usd ?? a.fdv_usd),
      liq_usd: reserveUsd,
      age_s: a.pool_created_at ? Math.max(0, Math.round((now - Date.parse(a.pool_created_at)) / 1000)) : null,
      chg_m5_pct: num(a.price_change_percentage?.m5),
      chg_h1_pct: num(a.price_change_percentage?.h1),
      buys_m5: num(a.transactions?.m5?.buys),
      sells_m5: num(a.transactions?.m5?.sells),
      vol_h1_usd: num(a.volume_usd?.h1),
      dex: text(pools[0].relationships?.dex?.data?.id, 32),
      pair: text(a.address, 80),
    },
  };
}

/** A pair page's token: the side that isn't the native coin or a stablecoin. */
export function tokenFromPair(chain: Chain, json: unknown): string | null {
  const body = json as { pairs?: DexPair[] | null; pair?: DexPair | null } | null;
  const p = body?.pairs?.[0] ?? body?.pair;
  if (!p?.baseToken?.address) return null;
  const baseIsQuoteLike = isNativeQuote(chain, p.baseToken.address) || STABLES.test(p.baseToken.symbol ?? '');
  const addr = baseIsQuoteLike && p.quoteToken?.address ? p.quoteToken.address : p.baseToken.address;
  return normAddress(chain, addr);
}

// ── live ticks ──────────────────────────────────────────────────────────────
// The site's own chart streams the price; the APIs lag it by seconds. Ticks relayed from the page (content.ts) are
// kept here and laid over every market read, so P&L, exit value, fills and orders all use the newest price.

export type Tick = {
  mcapUsd: number;
  priceUsd: number;
  ts: number;
  source: 'chain' | 'chart';
  /** exact pool reserves (native, tokens) when the source read them from the chain */
  pool?: { solReserve: number; tokenReserve: number };
};
const ticks = new Map<string, Tick>();
/** chart ticks arrive at least every 5 s while the site is open; chain ticks are the pool's state until the next swap */
const TICK_TTL = { chart: 12_000, chain: 120_000 };

export function applyTick(chain: Chain, address: string, t: Tick) {
  const key = `${chain}:${normAddress(chain, address)}`;
  const prev = ticks.get(key);
  // the chain is the source of truth: while it is streaming a token, ignore the chart for it
  if (prev?.source === 'chain' && t.source === 'chart' && t.ts - prev.ts < 30_000) return;
  if (!prev || t.ts >= prev.ts) ticks.set(key, t);
}

/**
 * Reprices a market to its latest live tick, if the tick is newer than the market's own data. Chain ticks carry the
 * pool's exact reserves; chart ticks only a price, so the pool moves along its constant-product curve (k unchanged):
 * native reserve × √r, token reserve ÷ √r for a price ratio r.
 */
export function withLive(m: Market, now = Date.now()): Market {
  const t = ticks.get(`${m.chain}:${m.address}`);
  if (!t || now - t.ts > TICK_TTL[t.source] || !(t.priceUsd > 0) || !(m.priceUsd > 0)) return m;
  // Any live tick within its TTL beats API data, even API data fetched after it: the API lags the chain and the
  // site's chart by seconds, so letting a later fetch win made the market cap snap back and the LIVE badge flicker.
  const s = Math.sqrt(t.priceUsd / m.priceUsd);
  return {
    ...m,
    priceUsd: t.priceUsd,
    pool: { ...m.pool, ...(t.pool ?? { solReserve: m.pool.solReserve * s, tokenReserve: m.pool.tokenReserve / s }) },
    context: { ...m.context, mcap_usd: t.mcapUsd, liq_usd: m.context.liq_usd == null ? null : m.context.liq_usd * s },
    updatedAt: t.ts,
    live: t.source,
  };
}

// ── I/O ─────────────────────────────────────────────────────────────────────

const DS = 'https://api.dexscreener.com';
const GT = 'https://api.geckoterminal.com/api/v2';

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res.json();
}

/** USD price of a chain's coin: the shared reader's (cached 60 s), so the extension and the server use the same. */
export async function nativeUsd(chain: Chain): Promise<number | null> {
  return (await sharedNativeUsd(chain)) || null;
}

const PUMP_SUPPLY = 1_000_000_000; // every pump.fun coin mints exactly 1B tokens

async function solanaRpc(method: string, params: unknown[]): Promise<any> {
  const res = await fetch(CHAINS.solana.rpcHttp!, {
    method: 'POST',
    signal: AbortSignal.timeout(5000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`rpc ${res.status}`);
  return (await res.json())?.result;
}

/**
 * A pump.fun coin still on its bonding curve, read straight from the chain: DexScreener lists new coins only
 * ~35-45 s after creation (measured), so this makes them tradable from the first second. The curve's address is
 * derived from the mint (PublicNode refuses getTokenLargestAccounts) and trusted only if pump.fun's program owns it.
 */
export async function marketFromPumpCurve(token: string, nUsd: number | null, now = Date.now()): Promise<Market | null> {
  if (!(nUsd && nUsd > 0)) return null;
  const curve = await pumpCurveAddress(token);
  const [acct, mint] = await Promise.all([
    solanaRpc('getAccountInfo', [curve, { encoding: 'base64', commitment: 'processed' }]),
    solanaRpc('getAccountInfo', [token, { encoding: 'jsonParsed' }]).catch(() => null),
  ]);
  const bytes = acct?.value?.owner === PUMP_PROGRAM ? fromBase64(acct.value.data[0]) : null;
  // a curve priced in another token (e.g. NVDAx) is valued by the shared reader; reading it as SOL would be wrong
  const r = bytes && !pumpCurveQuote(bytes) ? decodePumpCurve(bytes) : null;
  if (!r) return null; // not a pump.fun coin, or it finished its curve (then DexScreener has the PumpSwap pool)

  const meta = Array.isArray(mint?.value?.data?.parsed?.info?.extensions)
    ? mint.value.data.parsed.info.extensions.find((e: any) => e?.extension === 'tokenMetadata')?.state
    : null;
  const priceUsd = (r.solReserve / r.tokenReserve) * nUsd;
  return {
    chain: 'solana',
    address: token,
    symbol: text(meta?.symbol, 32),
    name: text(meta?.name, 64),
    image: '', // images.ts finds it from the same metadata
    pool: r,
    priceUsd,
    nativeUsd: nUsd,
    estimated: false,
    source: 'chain',
    updatedAt: now,
    labels: [],
    context: {
      mcap_usd: priceUsd * PUMP_SUPPLY,
      liq_usd: Math.max(0, 2 * (r.solReserve - PUMP_VIRTUAL_SOL) * nUsd),
      age_s: null, chg_m5_pct: null, chg_h1_pct: null, buys_m5: null, sells_m5: null, vol_h1_usd: null,
      dex: 'pumpfun', // so stream.ts streams this curve like any other pump.fun pool
      pair: curve,
    },
  };
}

/** Names, picture and activity from any listed pair, even one without liquidity (pricing comes from the reading). */
function bareFromPairs(chain: Chain, pairs: unknown, want: string, now = Date.now()): Market | null {
  const p = (Array.isArray(pairs) ? (pairs as DexPair[]) : []).find((x) => normAddress(chain, x?.baseToken?.address ?? '') === want);
  if (!p) return null;
  return {
    chain, address: want, symbol: text(p.baseToken?.symbol, 32), name: text(p.baseToken?.name, 64), image: safeImage(p.info?.imageUrl),
    pool: { solReserve: 0, tokenReserve: 0 }, priceUsd: 0, nativeUsd: 0, estimated: true, source: 'dexscreener', updatedAt: now,
    labels: Array.isArray(p.labels) ? p.labels.map((l) => text(l, 16)) : [],
    context: {
      mcap_usd: null, liq_usd: null,
      age_s: p.pairCreatedAt ? Math.max(0, Math.round((now - p.pairCreatedAt) / 1000)) : null,
      chg_m5_pct: num(p.priceChange?.m5), chg_h1_pct: num(p.priceChange?.h1),
      buys_m5: num(p.txns?.m5?.buys), sells_m5: num(p.txns?.m5?.sells), vol_h1_usd: num(p.volume?.h1),
      dex: text(p.dexId, 32), pair: text(p.pairAddress, 80),
    },
  };
}

/**
 * Price, market cap, pool depth and the pool to stream: from the shared reading. No reading, no tradable pool. `m` is null
 * for a coin no listing knows yet (a fresh launchpad curve): then its chain, address and on-chain names make the market.
 */
export function withReading(m: Market | null, r: Reading | null, chain: Chain, address: string, names?: { name: string; symbol: string }): Market | null {
  if (!r?.reserves) return m && m.priceUsd > 0 && m.pool.solReserve > 0 ? m : null;
  const base = m ?? ({
    chain, address, symbol: text(names?.symbol, 32), name: text(names?.name, 64), image: '', labels: [], updatedAt: Date.now(),
    pool: { solReserve: 0, tokenReserve: 0 }, priceUsd: 0, nativeUsd: 0, estimated: false, source: 'chain',
    context: { mcap_usd: null, liq_usd: null, age_s: null, chg_m5_pct: null, chg_h1_pct: null, buys_m5: null, sells_m5: null, vol_h1_usd: null, dex: '', pair: '' },
  } as Market);
  const sol = r.reserves.solReserve;
  return {
    ...base,
    pool: { solReserve: sol, tokenReserve: r.reserves.tokenReserve, ...(r.taxBps ? { taxBps: r.taxBps } : {}) },
    priceUsd: r.priceUsd,
    nativeUsd: r.nativeUsd,
    estimated: r.estimated,
    drained: r.drained,
    source: r.source === 'pump-curve' || r.source === 'pumpswap' || r.source === 'evm-pool' || r.source === 'chain-pool' ? 'chain' : r.source,
    context: {
      ...base.context,
      mcap_usd: r.drained ? null : r.mcapUsd,
      // on a pump.fun curve only the real SOL counts as liquidity (the 30 virtual SOL is not there to sell into)
      // from the reading's own reserves (listed liquidity figures can be wildly wrong)
      liq_usd: r.dex === 'pumpfun' ? Math.max(0, 2 * (sol - PUMP_VIRTUAL_SOL) * r.nativeUsd) : 2 * sol * r.nativeUsd,
      dex: r.dex,
      pair: r.pair,
    },
  };
}

// Pools the shared reader found on chain, kept in extension storage: the background worker (orders) starts cold often,
// and without them a coin GeckoTerminal is refusing to name (rate limit) would have no price until it answers again.
const POOLS_KEY = 'trench.pools';
const storage = (globalThis as { chrome?: typeof chrome }).chrome?.storage?.local;
let saved = '';
const poolsLoaded = (async () => {
  const got = ((await storage?.get(POOLS_KEY).catch(() => null)) ?? {}) as Record<string, Record<string, KnownPool> | undefined>;
  for (const [k, v] of Object.entries(got[POOLS_KEY] ?? {})) if (!knownPools.has(k)) knownPools.set(k, v);
  saved = JSON.stringify([...knownPools]);
})();

/** The shared reading, with the remembered pools loaded first and saved after if they changed. */
async function readPrice(chain: Chain, address: string, opts: { pairs?: unknown }): Promise<Reading | null> {
  await poolsLoaded;
  const r = await sharedReadPrice(chain, address, opts);
  const now = JSON.stringify([...knownPools]);
  if (storage && now !== saved) {
    saved = now;
    await storage.set({ [POOLS_KEY]: Object.fromEntries(knownPools) }).catch(() => {});
  }
  return r;
}

const marketCache = new Map<string, { at: number; market: Market | null }>();
// GeckoTerminal allows ~30 calls a minute: ask it about a coin at most every 15 s, and keep its last answer through refusals.
const gtCache = new Map<string, { tried: number; got: number; market: Market | null }>();
const GT_EVERY = 15_000;
const GT_KEEP = 5 * 60_000;

async function geckoMarket(chain: Chain, token: string, key: string): Promise<Market | null> {
  const hit = gtCache.get(key);
  const now = Date.now();
  if (hit && now - hit.tried < GT_EVERY) return now - hit.got < GT_KEEP ? hit.market : null;
  gtCache.set(key, { tried: now, got: hit?.got ?? 0, market: hit?.market ?? null }); // a refusal also waits GT_EVERY
  try {
    const market = marketFromGecko(chain, await getJson(`${GT}/networks/${CHAINS[chain].gt}/tokens/${token}/pools?include=base_token`), token);
    gtCache.set(key, { tried: now, got: Date.now(), market });
    return market;
  } catch {
    return hit && now - hit.got < GT_KEEP ? hit.market : null;
  }
}

/** Live market for a token. `fresh` skips the 2 s cache (use it right before a fill). */
export async function fetchMarket(chain: Chain, token: string, fresh = false): Promise<Market | null> {
  const key = `${chain}:${normAddress(chain, token)}`;
  const hit = marketCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 2000) return hit.market && withLive(hit.market);
  const c = CHAINS[chain];
  const want = normAddress(chain, token);
  const [pairs, nUsd] = await Promise.all([getJson(`${DS}/tokens/v1/${c.ds}/${token}`).catch(() => []), nativeUsd(chain)]);
  // price, market cap and pool depth: the shared reading (the server checks trades with the same one)
  const reading = await readPrice(chain, want, { pairs }).catch(() => null);
  // names, picture, age, volume: from whichever source has them
  let market = marketFromPairs(chain, pairs, token, nUsd) ?? bareFromPairs(chain, pairs, want);
  if (!market && chain === 'solana') market = await marketFromPumpCurve(want, nUsd).catch(() => null);
  if (!market) market = await geckoMarket(chain, token, key);
  market = withReading(market, reading, chain, want, market ? undefined : await tokenNames(chain, want).catch(() => undefined));
  marketCache.set(key, { at: Date.now(), market });
  return market && withLive(market);
}

/** Many prices at once (portfolio, orders). Returns chain:address → Market. DexScreener 30 per request, each priced by the shared reader. */
// Background re-reads (positions, orders) share 4 slots, so many open positions can't flood the free RPCs and starve
// the coin on screen (fetchMarket skips the queue). A drained coin is re-read once a minute, not every round.
const BACKGROUND_SLOTS = 4;
const DRAINED_EVERY = 60_000;
let slots = BACKGROUND_SLOTS;
const queue: (() => void)[] = [];
export async function inSlot<T>(f: () => Promise<T>): Promise<T> {
  if (slots > 0) slots--;
  else await new Promise<void>((go) => queue.push(go));
  try {
    return await f();
  } finally {
    const next = queue.shift();
    if (next) next();
    else slots++;
  }
}

/** Markets for many tokens (open positions, orders). A reading younger than `maxAgeMs` is reused. */
export async function fetchMarkets(items: { chain: Chain; address: string }[], maxAgeMs = 2000): Promise<Map<string, Market>> {
  const out = new Map<string, Market>();
  const byChain = new Map<Chain, string[]>();
  const now = Date.now();
  for (const i of items) {
    const a = normAddress(i.chain, i.address);
    const hit = marketCache.get(`${i.chain}:${a}`);
    if (hit?.market && now - hit.at < (hit.market.drained ? Math.max(maxAgeMs, DRAINED_EVERY) : maxAgeMs)) {
      out.set(`${i.chain}:${a}`, withLive(hit.market));
      continue;
    }
    byChain.set(i.chain, [...new Set([...(byChain.get(i.chain) ?? []), a])]);
  }
  await Promise.all(
    [...byChain].map(async ([chain, addrs]) => {
      const nUsd = await nativeUsd(chain);
      for (let i = 0; i < addrs.length; i += 30) {
        const chunk = addrs.slice(i, i + 30);
        const pairs = await getJson(`${DS}/tokens/v1/${CHAINS[chain].ds}/${chunk.join(',')}`).catch(() => []);
        await Promise.all(chunk.map(async (a) => {
          const mine = (Array.isArray(pairs) ? pairs : []).filter((p: DexPair) => normAddress(chain, p?.baseToken?.address ?? '') === a);
          const reading = await inSlot(() => readPrice(chain, a, { pairs: mine })).catch(() => null);
          const listed = marketFromPairs(chain, mine, a, nUsd) ?? bareFromPairs(chain, mine, a);
          const m = withReading(listed, reading, chain, a, listed ? undefined : await tokenNames(chain, a).catch(() => undefined));
          if (m) {
            out.set(`${chain}:${a}`, withLive(m));
            marketCache.set(`${chain}:${a}`, { at: Date.now(), market: m });
          }
        }));
      }
    }),
  );
  return out;
}

/** Turns what the page URL shows (token, pair, or an EVM address on an unnamed chain) into a tradable token. */
export async function resolvePage(page: PageToken): Promise<{ chain: Chain; address: string } | null> {
  const chains = page.chain === 'evm' ? EVM_CHAINS : [page.chain];
  for (const chain of chains) {
    const c = CHAINS[chain];
    if (page.kind === 'pair_or_token') {
      const pair = await getJson(`${DS}/latest/dex/pairs/${c.ds}/${page.address}`).catch(() => null);
      const token = tokenFromPair(chain, pair);
      if (token) return { chain, address: token };
    }
    // a token address: on a single known chain trust it, on an unnamed EVM chain confirm it trades there
    if (page.address.length <= 44 && (chains.length === 1 || (await fetchMarket(chain, page.address).catch(() => null)))) {
      return { chain, address: normAddress(chain, page.address) };
    }
  }
  return null;
}
