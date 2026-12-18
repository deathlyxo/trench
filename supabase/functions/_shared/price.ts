// One price reading for the extension (apps/extension/src/market.ts) and the server (record-trade): the same
// sources in the same order with the same checks, so the panel, the chart lines and the server's trade check agree.
//
// Freshest and most exact first:
//   Solana: the pump.fun bonding curve, then a PumpSwap pool, read from the chain (what the extension streams)
//   BSC / RH: the busiest listed v2 or v3 pool against BNB / ETH, read from the chain; market cap from the coin's own
//        totalSupply (Uniswap v4 pools, common on RH, are not plain contracts: those use the listings below)
//   then DexScreener: its price checked against its own reserves (it is sometimes off by a decimals factor), pools
//        with no liquidity skipped (an emptied launch curve says nothing about today's price)
//   then GeckoTerminal: the pool with the most trading (its listed liquidity can be wildly wrong); a PumpSwap pool
//        found there is read from the chain too. Asked about a coin at most every 15 s (~30 calls a minute allowed).
// Plain fetch and JSON only: runs in the browser extension and in Deno Edge Functions.
import { PUMP_PROGRAM, decodePumpCurve, decodePumpSwapPool, fromBase64, pumpCurveAddress, pumpCurveQuote, pumpSwapReserves, u64, type Reserves } from './solana.ts';

export type PriceChain = 'solana' | 'bsc' | 'robinhood';

export type Reading = {
  mcapUsd: number;
  priceUsd: number;
  nativeUsd: number;
  source: 'pump-curve' | 'pumpswap' | 'evm-pool' | 'dexscreener' | 'geckoterminal';
  /** the pool the reading came from (the extension streams it; the server can be told to read it) */
  dex: string;
  pair: string;
  /** pool depth in native coin and tokens; estimated when only a USD liquidity figure was available */
  reserves: Reserves | null;
  estimated: boolean;
  /** the pool holds under MIN_POOL_USD of the chain's coin (rugged or emptied): its spot price is leftover dust, so
   * price and market cap are 0 (unknown); the reserves stay, so a fill or exit value is what selling into it returns */
  drained?: boolean;
};

export const NETWORK: Record<PriceChain, { ds: string; gt: string; wrapped: string }> = {
  solana: { ds: 'solana', gt: 'solana', wrapped: 'So11111111111111111111111111111111111111112' },
  bsc: { ds: 'bsc', gt: 'bsc', wrapped: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c' },
  robinhood: { ds: 'robinhood', gt: 'robinhood', wrapped: '0x0bd7d308f8e1639fab988df18a8011f41eacad73' },
};
const STABLES = /^(USDC|USDT|USD1|USDG|FDUSD|DAI|USDC\.E|BUSD)$/i;
const SOLANA_RPC = 'https://solana-rpc.publicnode.com';
// free HTTP endpoints that answer browsers and extensions (CORS *): BSC's PublicNode, Robinhood Chain's official RPC
const EVM_RPC: Partial<Record<PriceChain, string>> = { bsc: 'https://bsc-rpc.publicnode.com', robinhood: 'https://rpc.mainnet.chain.robinhood.com' };
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const PUMP_SUPPLY = 1e9; // every pump.fun coin mints exactly 1B tokens
/** Least SOL a pool named by the extension must hold: a tiny pool picked by the client could be pushed around. Pools
 * found on DexScreener or GeckoTerminal are read whatever their size: a drained pool's real state beats a stale listing. */
export const MIN_POOL_SOL = 5;
/** A pool holding less of the chain's coin than this, in USD, is drained (seen: OLLIE after its rug, 0.0000008 SOL). */
export const MIN_POOL_USD = 100;
/** A listed market cap below this is too rounded to give the supply (cent rounding: at most 0.005% off from $100). */
const MIN_LISTED_MCAP = 100;

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const same = (chain: PriceChain, a: string, b: string) => (chain === 'solana' ? a === b : a.toLowerCase() === b.toLowerCase());

async function getJson(url: string, init?: RequestInit): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(5000), headers: { accept: 'application/json', ...init?.headers } });
  if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}`);
  return r.json();
}

async function solanaRpc(method: string, params: unknown[]): Promise<any> {
  const d = await getJson(SOLANA_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return d?.result;
}

const nativeCache = new Map<PriceChain, { at: number; usd: number }>();

/** USD price of the chain's coin from its deepest stablecoin pair on DexScreener. Cached 60 s, stale on errors. */
export async function nativeUsd(chain: PriceChain): Promise<number> {
  const hit = nativeCache.get(chain);
  if (hit && Date.now() - hit.at < 60_000) return hit.usd;
  try {
    const pairs = await getJson(`https://api.dexscreener.com/tokens/v1/${NETWORK[chain].ds}/${NETWORK[chain].wrapped}`);
    const best = (Array.isArray(pairs) ? pairs : [])
      .filter((p: any) => same(chain, p.baseToken?.address ?? '', NETWORK[chain].wrapped) && STABLES.test(p.quoteToken?.symbol ?? ''))
      .sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
    const usd = n(best?.priceUsd);
    if (usd > 0) {
      nativeCache.set(chain, { at: Date.now(), usd });
      return usd;
    }
  } catch {
    /* fall through to the stale value */
  }
  return hit?.usd ?? 0;
}

const reading = (r: Reserves, nUsd: number, supply: number, source: Reading['source'], dex: string, pair: string, estimated = false): Reading => {
  const priceUsd = (r.solReserve / r.tokenReserve) * nUsd;
  return { mcapUsd: priceUsd * supply, priceUsd, nativeUsd: nUsd, source, dex, pair, reserves: r, estimated };
};

/** A pump.fun coin still on its bonding curve (virtual reserves, exact). Null once it has graduated. */
async function pumpCurve(address: string, nUsd: number): Promise<Reading | null> {
  const curve = await pumpCurveAddress(address);
  const v = (await solanaRpc('getAccountInfo', [curve, { encoding: 'base64' }]))?.value;
  if (v?.owner !== PUMP_PROGRAM) return null;
  const bytes = fromBase64(v.data?.[0] ?? '');
  const r = decodePumpCurve(bytes);
  if (!r) return null;
  const quote = pumpCurveQuote(bytes);
  // the mint's supply, as GMGN counts it: "mayhem mode" curves (byte @81 = 1) mint 2B, not 1B
  const supply = (await chainSupply('solana', address).catch(() => null)) ?? PUMP_SUPPLY;
  if (!quote || quote === NETWORK.solana.wrapped) return reading(r, nUsd, supply, 'pump-curve', 'pumpfun', curve);
  // priced in another token (e.g. NVDAx): its amount with its own decimals, valued in SOL. Not 'pumpfun': the
  // extension's live curve stream decodes curves as SOL, so these get a fresh reading every few seconds instead.
  const [decimals, quoteUsd] = await Promise.all([mintDecimals(quote), tokenUsd(quote)]);
  if (!(decimals >= 0) || !(quoteUsd > 0)) return null;
  const quoteAmount = Number(u64(bytes, 16)) / 10 ** decimals;
  return reading({ solReserve: (quoteAmount * quoteUsd) / nUsd, tokenReserve: r.tokenReserve }, nUsd, supply, 'pump-curve', 'pumpfun-quote', curve);
}

const decimalsCache = new Map<string, number>();
async function mintDecimals(mint: string): Promise<number> {
  const hit = decimalsCache.get(mint);
  if (hit != null) return hit;
  const d = Number((await solanaRpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }]))?.value?.data?.parsed?.info?.decimals);
  if (d >= 0) decimalsCache.set(mint, d);
  return d;
}

const usdCache = new Map<string, { at: number; usd: number }>();
/** A Solana token's USD price from its deepest DexScreener pair (the quote token of a non-SOL curve). Cached 60 s. */
async function tokenUsd(mint: string): Promise<number> {
  const hit = usdCache.get(mint);
  if (hit && Date.now() - hit.at < 60_000) return hit.usd;
  const pairs = await getJson(`https://api.dexscreener.com/tokens/v1/solana/${mint}`).catch(() => []);
  const best = (Array.isArray(pairs) ? pairs : []).filter((p: any) => p.baseToken?.address === mint).sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
  const usd = n(best?.priceUsd);
  if (usd > 0) usdCache.set(mint, { at: Date.now(), usd });
  return usd || hit?.usd || 0;
}

/** A PumpSwap pool read from the chain, if it really holds this coin against SOL (and at least minSol of it). */
export async function pumpSwap(pool: string, address: string, nUsd: number, supply: number, minSol = 0): Promise<Reading | null> {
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
  return r && r.solReserve >= minSol ? reading(r, nUsd, supply, 'pumpswap', 'pumpswap', pool) : null;
}

async function ethCall(chain: PriceChain, to: string, data: string): Promise<string | null> {
  const d = await getJson(EVM_RPC[chain]!, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
  });
  return typeof d?.result === 'string' && d.result.length > 2 ? d.result : null; // a revert (wrong pool type) is an error
}
const word = (hex: string, i: number) => BigInt('0x' + (hex.slice(2 + 64 * i, 2 + 64 * (i + 1)) || '0'));
const addressOf = (hex: string) => ('0x' + hex.slice(-40)).toLowerCase();
const pad = (addr: string) => addr.slice(2).toLowerCase().padStart(64, '0');

const supplyCache = new Map<string, { at: number; supply: number }>();
/**
 * The coin's supply from the chain, cached 10 min (stale kept through errors): the mint's supply on Solana, totalSupply on
 * BSC / RH. Burned tokens count, as on GMGN (seen: 792M of a 1B coin at 0x…dead, GMGN still prices all 1B).
 */
export async function chainSupply(chain: PriceChain, address: string): Promise<number | null> {
  const key = `${chain}:${address}`;
  const hit = supplyCache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.supply;
  let supply = 0;
  try {
    if (chain === 'solana') {
      const info = (await solanaRpc('getAccountInfo', [address, { encoding: 'jsonParsed' }]))?.value?.data?.parsed?.info;
      supply = n(info?.supply) / 10 ** n(info?.decimals);
    } else {
      const [total, dec] = await Promise.all([ethCall(chain, address, '0x18160ddd'), ethCall(chain, address, '0x313ce567')]);
      const d = dec ? Number(word(dec, 0)) : NaN;
      if (total && d >= 0 && d <= 36) supply = Number(word(total, 0)) / 10 ** d;
    }
  } catch {
    /* fall through: stale or none */
  }
  if (supply > 0) supplyCache.set(key, { at: Date.now(), supply });
  return supply > 0 ? supply : hit?.supply ?? null;
}

// what a pool holds and the coin's decimals and supply rarely change: read them once per 10 minutes
const evmStatic = new Map<string, { at: number; coinIs0: boolean; decimals: number; supply: number } | null>();
async function evmPoolInfo(chain: PriceChain, pool: string, coin: string) {
  const key = `${chain}:${pool}:${coin}`;
  const hit = evmStatic.get(key);
  if (hit !== undefined && (hit === null || Date.now() - hit.at < 600_000)) return hit;
  const [t0, t1, dec, total] = await Promise.all([
    ethCall(chain, pool, '0x0dfe1681'), ethCall(chain, pool, '0xd21220a7'), ethCall(chain, coin, '0x313ce567'), ethCall(chain, coin, '0x18160ddd'),
  ]);
  const w = NETWORK[chain].wrapped;
  const a0 = t0 && addressOf(t0);
  const a1 = t1 && addressOf(t1);
  const coinIs0 = a0 === coin && a1 === w;
  const pairs = coinIs0 || (a1 === coin && a0 === w); // the pool must really hold this coin against the chain's coin
  const decimals = dec ? Number(word(dec, 0)) : NaN;
  const info = pairs && decimals >= 0 && decimals <= 36 && total ? { at: Date.now(), coinIs0, decimals, supply: Number(word(total, 0)) / 10 ** decimals } : null;
  evmStatic.set(key, info);
  return info;
}

/** A v2 or v3 pool on BSC / RH against BNB / ETH, read from the chain (both wrapped coins have 18 decimals). */
export async function evmPool(chain: PriceChain, pool: string, coin: string, nUsd: number, dex: string, circulating: number | null = null): Promise<Reading | null> {
  if (!EVM_RPC[chain] || !EVM_ADDRESS.test(pool)) return null;
  const info = await evmPoolInfo(chain, pool.toLowerCase(), coin.toLowerCase());
  if (!info || !(info.supply > 0)) return null;
  const supply = circulating ?? info.supply;
  const v2 = await ethCall(chain, pool, '0x0902f1ac').catch(() => null); // getReserves(): v2 only
  if (v2) {
    const r0 = word(v2, 0);
    const r1 = word(v2, 1);
    const r = { tokenReserve: Number(info.coinIs0 ? r0 : r1) / 10 ** info.decimals, solReserve: Number(info.coinIs0 ? r1 : r0) / 1e18 };
    return r.solReserve > 0 && r.tokenReserve > 0 ? reading(r, nUsd, supply, 'evm-pool', dex, pool) : null;
  }
  // v3: the exact price from slot0's sqrtPriceX96; depth from the pool's BNB / ETH balance (an estimate: ranges differ)
  const [slot0, bal] = await Promise.all([ethCall(chain, pool, '0x3850c7bd'), ethCall(chain, NETWORK[chain].wrapped, '0x70a08231' + pad(pool))]);
  if (!slot0 || !bal) return null;
  const raw1per0 = Number(word(slot0, 0)) ** 2 / 2 ** 192;
  const priceNative = (info.coinIs0 ? raw1per0 : 1 / raw1per0) * 10 ** info.decimals / 1e18;
  const sol = Number(word(bal, 0)) / 1e18;
  if (!(priceNative > 0 && sol > 0)) return null;
  return { ...reading({ solReserve: sol, tokenReserve: sol / priceNative }, nUsd, supply, 'evm-pool', dex, pool), estimated: true };
}

/** DexScreener's busiest pool with liquidity, its price checked against its own reserves. */
function fromPairs(chain: PriceChain, mine: any[], nUsd: number, supply: number | null): Reading | null {
  const best = mine.filter((p) => n(p.marketCap ?? p.fdv) > 0 && n(p.liquidity?.usd) > 0).sort((a, b) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
  if (!best) return null;
  const solQuote = same(chain, best.quoteToken?.address ?? '', NETWORK[chain].wrapped);
  const base = n(best.liquidity?.base);
  const quote = n(best.liquidity?.quote);
  const dsPrice = n(best.priceNative);
  const poolPrice = solQuote && base > 0 && quote > 0 ? quote / base : 0;
  const fix = poolPrice > 0 && dsPrice > 0 && Math.abs(Math.log(poolPrice / dsPrice)) > Math.log(2) ? poolPrice / dsPrice : 1;
  const priceUsd = n(best.priceUsd) * fix;
  const usd = nUsd > 0 ? nUsd : solQuote && dsPrice > 0 ? n(best.priceUsd) / dsPrice : 0;
  // reserves: exact when quoted in the native coin; otherwise half the USD liquidity on each side
  const reserves = poolPrice > 0 ? { solReserve: quote, tokenReserve: base } : usd > 0 && priceUsd > 0 ? { solReserve: n(best.liquidity?.usd) / 2 / usd, tokenReserve: n(best.liquidity?.usd) / 2 / priceUsd } : null;
  return {
    mcapUsd: supply ? priceUsd * supply : n(best.marketCap ?? best.fdv) * fix, priceUsd, nativeUsd: usd, source: 'dexscreener',
    dex: String(best.dexId ?? ''), pair: String(best.pairAddress ?? ''), reserves, estimated: poolPrice <= 0,
  };
}

/**
 * Last resort: DexScreener's busiest pool that traded in the last hour but lists no liquidity (Uniswap v4 pools on RH).
 * Price and market cap only: enough for the server's check; the extension needs depth to fill, so it waits for one.
 * An emptied launch curve has no recent trades and is never used.
 */
function activeWithoutDepth(mine: any[], nUsd: number, supply: number | null): Reading | null {
  const trades = (p: any) => n(p.txns?.h1?.buys) + n(p.txns?.h1?.sells);
  const p = mine.filter((x) => trades(x) > 0 && n(x.priceUsd) > 0 && n(x.marketCap ?? x.fdv) > 0).sort((a, b) => trades(b) - trades(a))[0];
  return p ? { mcapUsd: supply ? n(p.priceUsd) * supply : n(p.marketCap ?? p.fdv), priceUsd: n(p.priceUsd), nativeUsd: nUsd, source: 'dexscreener', dex: String(p.dexId ?? ''), pair: String(p.pairAddress ?? ''), reserves: null, estimated: true } : null;
}

// GeckoTerminal allows ~30 calls a minute: ask about a coin at most every 15 s and keep its last answer through refusals.
// Callers that overlap share the request already on its way.
const gtCache = new Map<string, { at: number; got: number; pools: any[]; pending?: Promise<any[]> }>();
async function gtPools(chain: PriceChain, address: string): Promise<any[]> {
  const key = `${chain}:${address}`;
  const hit = gtCache.get(key);
  const now = Date.now();
  if (hit?.pending) return hit.pending;
  if (hit && now - hit.at < 15_000) return now - hit.got < 300_000 ? hit.pools : [];
  const pending = getJson(`https://api.geckoterminal.com/api/v2/networks/${NETWORK[chain].gt}/tokens/${address}/pools?include=dex`).then(
    (d) => {
      const pools = (d?.data ?? []).filter((p: any) => {
        const id = String(p.relationships?.base_token?.data?.id ?? '');
        return same(chain, id.slice(id.indexOf('_') + 1), address);
      });
      gtCache.set(key, { at: now, got: Date.now(), pools });
      return pools;
    },
    () => {
      const kept = hit && now - hit.got < 300_000 ? hit.pools : [];
      gtCache.set(key, { at: now, got: hit?.got ?? 0, pools: hit?.pools ?? [] }); // a refusal also waits 15 s
      return kept;
    },
  );
  gtCache.set(key, { at: now, got: hit?.got ?? 0, pools: hit?.pools ?? [], pending });
  return pending;
}

/** GeckoTerminal's busiest pool (24 h volume, then liquidity); a PumpSwap pool there is read from the chain. */
async function fromGecko(chain: PriceChain, address: string, nUsd: number, supply: number | null): Promise<Reading | null> {
  const vol = (p: any) => n(p.attributes?.volume_usd?.h24);
  const pools = (await gtPools(chain, address)).slice().sort((a, b) => vol(b) - vol(a) || n(b.attributes?.reserve_in_usd) - n(a.attributes?.reserve_in_usd));
  const best = pools[0];
  const a = best?.attributes;
  if (!a) return null;
  const dex = String(best.relationships?.dex?.data?.id ?? '');
  const priceUsd = n(a.base_token_price_usd);
  const priceNative = n(a.base_token_price_native_currency);
  const usd = nUsd > 0 ? nUsd : priceUsd > 0 && priceNative > 0 ? priceUsd / priceNative : 0;
  const coinSupply = supply ?? (priceUsd > 0 && n(a.fdv_usd) > 0 ? n(a.fdv_usd) / priceUsd : PUMP_SUPPLY);
  if (chain === 'solana' && dex === 'pumpswap' && usd > 0) {
    const live = await pumpSwap(String(a.address), address, usd, coinSupply).catch(() => null);
    if (live) return live;
  }
  if (chain !== 'solana' && usd > 0) {
    const live = await evmPool(chain, String(a.address), address, usd, dex, supply).catch(() => null);
    if (live) return live;
  }
  // price x supply: GeckoTerminal's own market-cap figure can be broken when its price isn't (seen: $310M for a $200K coin)
  const mcapUsd = priceUsd * coinSupply;
  if (!(priceUsd > 0 && mcapUsd > 0 && usd > 0)) return null;
  const sol = n(a.reserve_in_usd) / 2 / usd;
  return {
    mcapUsd, priceUsd, nativeUsd: usd, source: 'geckoterminal', dex, pair: String(a.address ?? ''),
    reserves: sol > 0 ? { solReserve: sol, tokenReserve: (sol * usd) / priceUsd } : null, estimated: true,
  };
}

/**
 * The reading both sides use. `pairs`: DexScreener's /tokens/v1 answer if the caller already has it. `pool`: a
 * PumpSwap pool to read on chain (the server is told the pool the extension priced from; it is still checked).
 */
export async function readPrice(chain: PriceChain, address: string, opts: { pairs?: unknown; pool?: string } = {}): Promise<Reading | null> {
  const key = `${chain}:${address}`;
  const r = await readFresh(chain, address, opts);
  if (r && isDrained(r)) return drained(r); // never a stale listing instead
  if (r?.reserves && (r.source === 'pumpswap' || r.source === 'evm-pool')) {
    const known = { source: r.source, dex: r.dex, pair: r.pair, supply: r.mcapUsd / r.priceUsd };
    knownPools.delete(key); // newest last, so the oldest are the ones trimmed
    knownPools.set(key, known);
    if (knownPools.size > MAX_KNOWN_POOLS) knownPools.delete(knownPools.keys().next().value!);
    return r;
  }
  if (r?.reserves) return r;
  // no pool named this time (GeckoTerminal refuses past ~30 calls a minute): read the one found before
  const k = knownPools.get(key);
  const nUsd = k ? await nativeUsd(chain) : 0;
  const again = k && nUsd > 0
    ? await (k.source === 'pumpswap' ? pumpSwap(k.pair, address, nUsd, k.supply, MIN_POOL_SOL) : evmPool(chain, k.pair, address, nUsd, k.dex, k.supply)).catch(() => null)
    : null;
  return again && isDrained(again) ? drained(again) : again ?? r;
}

// Only exact reserves read from the chain: listed liquidity figures can be wildly wrong while the listed price is right,
// and a v3/v4 pool's coin balance is only an estimate of its depth (seen: a live Uniswap v3 pool holding $45 of ETH).
const isDrained = (r: Reading) =>
  (r.source === 'pump-curve' || r.source === 'pumpswap' || r.source === 'evm-pool') && !r.estimated && !!r.reserves &&
  r.reserves.solReserve * r.nativeUsd < MIN_POOL_USD;
const drained = (r: Reading): Reading => ({ ...r, mcapUsd: 0, priceUsd: 0, drained: true });

/**
 * Pools read from the chain, per coin (`chain:address`), with the coin's supply. Tried again when DexScreener and
 * GeckoTerminal can't name a pool, so a coin that priced once keeps pricing. The extension keeps it across restarts.
 */
export type KnownPool = { source: 'pumpswap' | 'evm-pool'; dex: string; pair: string; supply: number };
export const knownPools = new Map<string, KnownPool>();
const MAX_KNOWN_POOLS = 1000;

async function readFresh(chain: PriceChain, address: string, opts: { pairs?: unknown; pool?: string }): Promise<Reading | null> {
  const nUsd = await nativeUsd(chain);
  if (chain === 'solana' && nUsd > 0) {
    const curve = await pumpCurve(address, nUsd).catch(() => null);
    if (curve) return curve;
  }
  const pairs = opts.pairs ?? (await getJson(`https://api.dexscreener.com/tokens/v1/${NETWORK[chain].ds}/${address}`).catch(() => []));
  const mine = (Array.isArray(pairs) ? pairs : []).filter((p: any) => same(chain, p?.baseToken?.address ?? '', address));
  // Supply as the terminals count it (GMGN, Axiom, Padre): the chain's, burned tokens included. DexScreener's market cap
  // uses its own "circulating" guess (seen: 208M of a 1B BSC coin, every market cap 4.8x low): only a fallback, and
  // not from a dead listing, which DexScreener rounds to the cent ($0.02544 shown as $0.03: OLLIE 18% high).
  const listed = mine.find((p: any) => n(p.marketCap ?? p.fdv) >= MIN_LISTED_MCAP && n(p.priceUsd) > 0);
  const supply = (await chainSupply(chain, address).catch(() => null)) ?? (listed ? n(listed.marketCap ?? listed.fdv) / n(listed.priceUsd) : null);
  if (chain === 'solana' && nUsd > 0) {
    const ps = mine.filter((p: any) => p.dexId === 'pumpswap').sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
    if (ps?.pairAddress) {
      const listed = await pumpSwap(ps.pairAddress, address, nUsd, supply ?? PUMP_SUPPLY).catch(() => null);
      if (listed) return listed;
    }
    if (opts.pool && opts.pool !== ps?.pairAddress) {
      const named = await pumpSwap(opts.pool, address, nUsd, supply ?? PUMP_SUPPLY, MIN_POOL_SOL).catch(() => null);
      if (named) return named;
    }
  }
  if (chain !== 'solana' && nUsd > 0) {
    const native = mine
      .filter((p: any) => same(chain, p.quoteToken?.address ?? '', NETWORK[chain].wrapped) && EVM_ADDRESS.test(p.pairAddress ?? '') && n(p.liquidity?.usd) > 0)
      .sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
    const live = native ? await evmPool(chain, native.pairAddress, address, nUsd, String(native.dexId ?? ''), supply).catch(() => null) : null;
    if (live) return live;
  }
  return fromPairs(chain, mine, nUsd, supply) ?? (await fromGecko(chain, address, nUsd, supply)) ?? activeWithoutDepth(mine, nUsd, supply);
}
