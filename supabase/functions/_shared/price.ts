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
import {
  CPMM_PROGRAM, DAMM_V2_CONFIGS, DAMM_V2_PROGRAM, DBC_PROGRAM, LAUNCHLAB_PROGRAM, PUMPSWAP_PROGRAM, PUMP_PROGRAM, dbcReserves,
  decodeCpmm, decodeDammV2, decodeDbcConfig, decodeDbcPool, decodeLaunchLab, decodePumpCurve, decodePumpSwapPool, fromBase58,
  fromBase64, mintsDescending, programAddress, pumpCurveAddress, pumpCurveQuote, pumpSwapReserves, sqrtReserves, u64,
  type DbcConfig, type Reserves,
} from './solana.ts';
import { FLAP, FOUR_MEME, PANCAKE_V2, PONS, UNISWAP_V4, asAddress, flapCurve, fourMemeCurve, fourMemeGraduated, padAddress, v4Reserves, words, type CurveState } from './evm-curves.ts';

export type PriceChain = 'solana' | 'bsc' | 'robinhood';

export type Reading = {
  mcapUsd: number;
  priceUsd: number;
  nativeUsd: number;
  /** chain-pool: a launchpad curve or DEX pool read from the chain (Meteora, Raydium, four.meme, flap.sh, Pons, Uniswap v4) */
  source: 'pump-curve' | 'pumpswap' | 'evm-pool' | 'chain-pool' | 'dexscreener' | 'geckoterminal';
  /** the pool the reading came from (the extension streams it; the server can be told to read it) */
  dex: string;
  pair: string;
  /** pool depth in native coin and tokens; estimated when only a USD liquidity figure was available */
  reserves: Reserves | null;
  estimated: boolean;
  /** the pool holds under MIN_POOL_USD of the chain's coin (rugged or emptied): its spot price is leftover dust, so
   * price and market cap are 0 (unknown); the reserves stay, so a fill or exit value is what selling into it returns */
  drained?: boolean;
  /** the coin's own tax on buys and sells, bps (flap.sh), charged in fills on top of our fee */
  taxBps?: number;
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
/** A pool holding less of the chain's coin than this, in USD, is drained (seen: OLLIE after its rug, 0.0000008 SOL; a live
 * $450 coin's pool held $65, so the line sits well below that). */
export const MIN_POOL_USD = 10;
/** A listed market cap below this is too rounded to give the supply (cent rounding: at most 0.005% off from $100). */
const MIN_LISTED_MCAP = 100;

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const same = (chain: PriceChain, a: string, b: string) => (chain === 'solana' ? a === b : a.toLowerCase() === b.toLowerCase());

async function getJson(url: string, init?: RequestInit): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(5000), headers: { accept: 'application/json', ...init?.headers } });
  if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}`);
  return r.json();
}

/** A free RPC refuses or drops calls under load (seen: many coins priced at once): one retry after a short pause. */
async function rpcJson(url: string, body: unknown): Promise<any> {
  const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  try {
    const d = await getJson(url, init);
    if (d?.error && /limit|busy|timeout|429|too many/i.test(String(d.error.message ?? ''))) throw new Error('rpc busy');
    return d;
  } catch {
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 400));
    return getJson(url, init);
  }
}

async function solanaRpc(method: string, params: unknown[]): Promise<any> {
  return (await rpcJson(SOLANA_RPC, { jsonrpc: '2.0', id: 1, method, params }))?.result;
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
/**
 * A Solana token's USD price (the quote token of a non-SOL curve or pool) from its deepest DexScreener pair, else from
 * our own reading of it (seen: a pump.fun curve quoted in another pump.fun coin DexScreener doesn't list). Cached 60 s.
 */
const valuing = new Set<string>();
async function tokenUsd(mint: string): Promise<number> {
  const hit = usdCache.get(mint);
  if (hit && Date.now() - hit.at < 60_000) return hit.usd;
  const pairs = await getJson(`https://api.dexscreener.com/tokens/v1/solana/${mint}`).catch(() => []);
  const best = (Array.isArray(pairs) ? pairs : []).filter((p: any) => p.baseToken?.address === mint).sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
  let usd = n(best?.priceUsd);
  // quote coins can chain (a coin quoted in a coin quoted in a third): follow up to 3, never in a circle
  if (!usd && !valuing.has(mint) && valuing.size < 3) {
    valuing.add(mint);
    try {
      usd = n((await readFresh('solana', mint, { pairs }).catch(() => null))?.priceUsd);
    } finally {
      valuing.delete(mint);
    }
  }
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
  const d = await rpcJson(EVM_RPC[chain]!, { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] });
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
const evmStatic = new Map<string, { at: number; coinIs0: boolean; decimals: number; supply: number; quote: string } | null>();
async function evmPoolInfo(chain: PriceChain, pool: string, coin: string) {
  const key = `${chain}:${pool}:${coin}`;
  const hit = evmStatic.get(key);
  if (hit !== undefined && (hit === null || Date.now() - hit.at < 600_000)) return hit;
  const [t0, t1, dec, total] = await Promise.all([
    ethCall(chain, pool, '0x0dfe1681'), ethCall(chain, pool, '0xd21220a7'), ethCall(chain, coin, '0x313ce567'), ethCall(chain, coin, '0x18160ddd'),
  ]);
  const a0 = t0 && addressOf(t0);
  const a1 = t1 && addressOf(t1);
  const coinIs0 = a0 === coin;
  // the pool must really hold this coin; the other side is the chain's coin or a token valued through it (seen: FXIon)
  const quote = coinIs0 ? a1 : a1 === coin ? a0 : null;
  const decimals = dec ? Number(word(dec, 0)) : NaN;
  const info = quote && decimals >= 0 && decimals <= 36 && total ? { at: Date.now(), coinIs0, decimals, supply: Number(word(total, 0)) / 10 ** decimals, quote } : null;
  evmStatic.set(key, info);
  return info;
}

/** A v2 or v3 pool on BSC / RH against BNB / ETH, read from the chain (both wrapped coins have 18 decimals). */
export async function evmPool(chain: PriceChain, pool: string, coin: string, nUsd: number, dex: string, circulating: number | null = null): Promise<Reading | null> {
  if (!EVM_RPC[chain] || !EVM_ADDRESS.test(pool)) return null;
  const info = await evmPoolInfo(chain, pool.toLowerCase(), coin.toLowerCase());
  if (!info || !(info.supply > 0)) return null;
  const supply = circulating ?? info.supply;
  // a token on the other side is valued in the chain's coin (its USD price and decimals)
  const q = info.quote === NETWORK[chain].wrapped ? { usd: nUsd, decimals: 18 } : await evmQuote(chain, info.quote);
  if (!q) return null;
  const toNative = (raw: number) => (raw / 10 ** q.decimals) * (q.usd / nUsd);
  const v2 = await ethCall(chain, pool, '0x0902f1ac').catch(() => null); // getReserves(): v2 only
  if (v2) {
    const r0 = word(v2, 0);
    const r1 = word(v2, 1);
    const r = { tokenReserve: Number(info.coinIs0 ? r0 : r1) / 10 ** info.decimals, solReserve: toNative(Number(info.coinIs0 ? r1 : r0)) };
    return r.solReserve > 0 && r.tokenReserve > 0 ? reading(r, nUsd, supply, 'evm-pool', dex, pool) : null;
  }
  // v3: the exact price from slot0's sqrtPriceX96; depth from the pool's balance of the other coin (an estimate: ranges differ)
  const [slot0, bal] = await Promise.all([ethCall(chain, pool, '0x3850c7bd'), ethCall(chain, info.quote, '0x70a08231' + pad(pool))]);
  if (!slot0 || !bal) return null;
  const raw1per0 = Number(word(slot0, 0)) ** 2 / 2 ** 192;
  const priceQuote = (info.coinIs0 ? raw1per0 : 1 / raw1per0) * 10 ** info.decimals / 10 ** q.decimals;
  const priceNative = priceQuote * (q.usd / nUsd);
  const sol = toNative(Number(word(bal, 0)));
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
  if (chain === 'solana' && usd > 0) {
    const live = await solanaPool(String(a.address), address, usd, coinSupply).catch(() => null);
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
  if (r?.reserves && (r.source === 'pumpswap' || r.source === 'evm-pool' || r.source === 'chain-pool')) {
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
  const again = k && nUsd > 0 ? await rereadKnown(chain, address, k, nUsd).catch(() => null) : null;
  return again && isDrained(again) ? drained(again) : again ?? r;
}

/** A remembered pool read again from the chain. */
function rereadKnown(chain: PriceChain, address: string, k: KnownPool, nUsd: number): Promise<Reading | null> {
  if (k.source === 'pumpswap') return pumpSwap(k.pair, address, nUsd, k.supply, MIN_POOL_SOL);
  if (k.source === 'evm-pool') return evmPool(chain, k.pair, address, nUsd, k.dex, k.supply);
  if (chain === 'solana') return solanaPool(k.pair, address, nUsd, k.supply, MIN_POOL_SOL);
  return /^0x[0-9a-fA-F]{64}$/.test(k.pair) ? v4Pool(chain, k.pair, address, nUsd, k.supply) : evmCurve(chain, address, nUsd, k.supply);
}

// Only exact reserves read from the chain: listed liquidity figures can be wildly wrong while the listed price is right,
// and a v3/v4 pool's coin balance is only an estimate of its depth (seen: a live Uniswap v3 pool holding $45 of ETH).
const isDrained = (r: Reading) =>
  (r.source === 'pump-curve' || r.source === 'pumpswap' || r.source === 'evm-pool' || r.source === 'chain-pool') && !r.estimated && !!r.reserves &&
  r.reserves.solReserve * r.nativeUsd < MIN_POOL_USD;
const drained = (r: Reading): Reading => ({ ...r, mcapUsd: 0, priceUsd: 0, drained: true });

/**
 * Pools read from the chain, per coin (`chain:address`), with the coin's supply. Tried again when DexScreener and
 * GeckoTerminal can't name a pool, so a coin that priced once keeps pricing. The extension keeps it across restarts.
 */
export type KnownPool = { source: 'pumpswap' | 'evm-pool' | 'chain-pool'; dex: string; pair: string; supply: number };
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
  const coinSupply = supply ?? PUMP_SUPPLY;
  const known = knownPools.get(`${chain}:${address}`);
  if (chain === 'solana' && nUsd > 0) {
    // Raydium LaunchLab (bonk.fun): its curve's address comes from the mint alone
    const launchLab = await launchLabCurve(address, nUsd, coinSupply).catch(() => null);
    if (launchLab) return launchLab;
    // every listed pool we can decode, deepest first (a dead Meteora curve listing leads to its DAMM v2 pool)
    const listedPools = mine.slice().sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd)).map((p: any) => String(p.pairAddress ?? ''));
    for (const pool of [...new Set(listedPools)].filter(Boolean).slice(0, 3)) {
      const r = await solanaPool(pool, address, nUsd, coinSupply).catch(() => null);
      if (r) return r;
    }
    for (const pool of [opts.pool, known?.pair]) {
      if (!pool || listedPools.includes(pool)) continue;
      const r = await solanaPool(pool, address, nUsd, known?.pair === pool ? known.supply : coinSupply, MIN_POOL_SOL).catch(() => null);
      if (r) return r;
    }
  }
  if (chain !== 'solana' && nUsd > 0) {
    // a launchpad curve (four.meme, flap.sh, Pons), or the DEX pool it graduated to
    const curve = await evmCurve(chain, address, nUsd, coinSupply).catch(() => null);
    if (curve) return curve;
    // Uniswap v4 pools: DexScreener's pair address is the pool id (32 bytes)
    const v4 = mine.filter((p: any) => /^0x[0-9a-fA-F]{64}$/.test(p.pairAddress ?? '')).sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
    // the listed pool, else the one read last time (both fast paths)
    const poolId = v4?.pairAddress ?? (known && /^0x[0-9a-fA-F]{64}$/.test(known.pair) ? known.pair : null);
    if (poolId) {
      const tokens: [string, string] | undefined = v4 ? [v4.baseToken?.address ?? '', v4.quoteToken?.address ?? ''] : undefined;
      const r = await v4Pool(chain, poolId, address, nUsd, coinSupply, tokens).catch(() => null);
      if (r && !r.drained) return r;
    }
    // nothing listed with liquidity outside v4: every v4 pool the coin has (lift.fun's API names one, the PoolManager's
    // Initialize events all, so a fresh graduate is found before any listing), deepest wins. lift.fun's answer alone
    // can be an empty pool (seen: a Pons coin), and the event names each pool's tokens where PositionManager can't.
    if (chain === 'robinhood' && !mine.some((p: any) => n(p.liquidity?.usd) > 0 && !/^0x[0-9a-fA-F]{64}$/.test(p.pairAddress ?? ''))) {
      const [lifted, logged] = await Promise.all([!mine.length ? liftPool(address).catch(() => null) : null, v4PoolsFromLogs(chain, address).catch(() => [])]);
      const ids = [...new Set([...(lifted ? [lifted] : []), ...logged])].slice(0, 8);
      const reads = (await Promise.all(ids.map((id) => v4Pool(chain, id, address, nUsd, coinSupply).catch(() => null)))).filter((r): r is Reading => !!r?.reserves);
      const deepest = reads.sort((a, b) => b.reserves!.solReserve - a.reserves!.solReserve)[0];
      if (deepest) return deepest;
    }
    const native = mine
      .filter((p: any) => same(chain, p.quoteToken?.address ?? '', NETWORK[chain].wrapped) && EVM_ADDRESS.test(p.pairAddress ?? '') && n(p.liquidity?.usd) > 0)
      .sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
    const live = native ? await evmPool(chain, native.pairAddress, address, nUsd, String(native.dexId ?? ''), supply).catch(() => null) : null;
    if (live) return live;
  }
  const listedOrGecko = fromPairs(chain, mine, nUsd, supply) ?? (await fromGecko(chain, address, nUsd, supply));
  if (listedOrGecko && !listedOrGecko.estimated) return listedOrGecko;
  // nothing read from the chain yet: find the coin's pool from its own recent transactions (a launch too new to be listed)
  if (chain === 'solana' && nUsd > 0) {
    // a coin can have several pools (some emptied): read them all and keep the deepest
    const found = (await discoverSolanaPools(address).catch(() => [])).slice(0, 4);
    const reads = (await Promise.all(found.map((pool) => solanaPool(pool, address, nUsd, coinSupply).catch(() => null)))).filter((r): r is Reading => !!r?.reserves);
    const deepest = reads.sort((a, b) => b.reserves!.solReserve - a.reserves!.solReserve)[0];
    if (deepest) return deepest;
  }
  return listedOrGecko ?? activeWithoutDepth(mine, nUsd, supply);
}

// ── Solana pools beyond pump.fun: Meteora DBC / DAMM v2, Raydium LaunchLab / CPMM ──────────────────────────────────────
const WSOL = NETWORK.solana.wrapped;
const USDC_SOL = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

async function accounts(keys: string[]): Promise<any[]> {
  return (await solanaRpc('getMultipleAccounts', [keys, { encoding: 'base64' }]))?.value ?? [];
}
const bytesOf = (v: any) => (v?.data?.[0] ? fromBase64(v.data[0]) : null);

/** A pool's raw reserves of this coin and of its quote mint, as a reading in SOL (a USDC or other quote is valued in SOL). */
async function solReading(tokenRaw: bigint, tokenDec: number, quoteRaw: bigint, quoteMint: string, nUsd: number, supply: number, dex: string, pool: string, minSol: number): Promise<Reading | null> {
  const quoteDec = quoteMint === WSOL ? 9 : await mintDecimals(quoteMint);
  const quoteUsd = quoteMint === WSOL ? nUsd : quoteMint === USDC_SOL ? 1 : await tokenUsd(quoteMint);
  if (!(quoteDec >= 0) || !(quoteUsd > 0) || tokenRaw <= 0n || quoteRaw <= 0n) return null;
  const solReserve = (Number(quoteRaw) / 10 ** quoteDec) * (quoteUsd / nUsd);
  const tokenReserve = Number(tokenRaw) / 10 ** tokenDec;
  return solReserve >= minSol ? reading({ solReserve, tokenReserve }, nUsd, supply, 'chain-pool', dex, pool) : null;
}

const dbcConfigs = new Map<string, DbcConfig | null>();
async function dbcConfig(address: string): Promise<DbcConfig | null> {
  if (!dbcConfigs.has(address)) dbcConfigs.set(address, decodeDbcConfig(bytesOf((await accounts([address]))[0]) ?? new Uint8Array()));
  return dbcConfigs.get(address)!;
}

/**
 * Any Solana pool we can decode that holds this coin, read from the chain: PumpSwap, Meteora DBC (a migrated curve leads
 * to its DAMM v2 pool), Meteora DAMM v2, Raydium LaunchLab, Raydium CPMM. Null for anything else.
 */
export async function solanaPool(pool: string, address: string, nUsd: number, supply: number, minSol = 0): Promise<Reading | null> {
  const acct = (await accounts([pool]))[0];
  const b = bytesOf(acct);
  if (!acct || !b) return null;
  if (acct.owner === PUMPSWAP_PROGRAM) return pumpSwap(pool, address, nUsd, supply, minSol);
  if (acct.owner === DBC_PROGRAM) {
    const p = decodeDbcPool(b);
    const config = p && p.baseMint === address ? await dbcConfig(p.config) : null;
    if (!p || !config) return null;
    if (p.migrated) {
      // the shared DAMM v2 configs give the graduate's pool; the "Customizable" option (6) uses a per-pool config, where
      // the shared one leads to a near-empty pool someone else made (seen): that pool is found from the coin's trades
      const damm = config.migrationFeeOption < 6 ? DAMM_V2_CONFIGS[config.migrationFeeOption] : undefined;
      if (!damm) return null;
      const next = await programAddress([new TextEncoder().encode('pool'), fromBase58(damm), ...mintsDescending(address, config.quoteMint)], DAMM_V2_PROGRAM);
      return solanaPool(next, address, nUsd, supply, minSol);
    }
    const r = dbcReserves(p, config);
    return r ? solReading(r.x, await mintDecimals(address), r.y, config.quoteMint, nUsd, supply, 'meteora-dbc', pool, minSol) : null;
  }
  if (acct.owner === DAMM_V2_PROGRAM) {
    const p = decodeDammV2(b);
    const r = p ? sqrtReserves(p.liquidity, p.sqrtPrice) : null;
    if (!p || !r) return null;
    if (p.mintA === address) return solReading(r.x, await mintDecimals(address), r.y, p.mintB, nUsd, supply, 'meteora-damm-v2', pool, minSol);
    if (p.mintB === address) return solReading(r.y, await mintDecimals(address), r.x, p.mintA, nUsd, supply, 'meteora-damm-v2', pool, minSol);
    return null;
  }
  if (acct.owner === LAUNCHLAB_PROGRAM) {
    const p = decodeLaunchLab(b);
    return p && p.trading && p.mintA === address ? solReading(p.x, p.decimalsA, p.y, p.mintB, nUsd, supply, 'launchlab', pool, minSol) : null;
  }
  if (acct.owner === CPMM_PROGRAM) {
    const p = decodeCpmm(b);
    if (!p || (p.mint0 !== address && p.mint1 !== address)) return null;
    const [v0, v1] = (await accounts([p.vault0, p.vault1])).map(bytesOf);
    if (!v0 || !v1 || v0.length < 72 || v1.length < 72) return null;
    const r0 = u64(v0, 64) - p.fees0;
    const r1 = u64(v1, 64) - p.fees1;
    return p.mint0 === address
      ? solReading(r0, p.decimals0, r1, p.mint1, nUsd, supply, 'raydium-cpmm', pool, minSol)
      : solReading(r1, p.decimals1, r0, p.mint0, nUsd, supply, 'raydium-cpmm', pool, minSol);
  }
  return null;
}

const notLaunchLab = new Map<string, number>();
/** A Raydium LaunchLab curve still trading: its pool is the PDA ["pool", mint, WSOL]. Misses are remembered 10 min. */
async function launchLabCurve(address: string, nUsd: number, supply: number): Promise<Reading | null> {
  if (Date.now() - (notLaunchLab.get(address) ?? 0) < 600_000) return null;
  const pool = await programAddress([new TextEncoder().encode('pool'), fromBase58(address), fromBase58(WSOL)], LAUNCHLAB_PROGRAM);
  const r = await solanaPool(pool, address, nUsd, supply);
  if (!r) notLaunchLab.set(address, Date.now());
  return r;
}

// accounts that are pools of each program, and where they keep the coin's mint
const POOL_SHAPES: Record<string, { size: number; mintAt: number[] }> = {
  [DBC_PROGRAM]: { size: 424, mintAt: [136] },
  [DAMM_V2_PROGRAM]: { size: 1112, mintAt: [168, 200] },
  [LAUNCHLAB_PROGRAM]: { size: 429, mintAt: [205] },
  [CPMM_PROGRAM]: { size: 637, mintAt: [168, 200] },
  [PUMPSWAP_PROGRAM]: { size: 0, mintAt: [43, 75] },
};
const discovered = new Map<string, { at: number; pools: string[] }>();
/**
 * A coin no listing prices from the chain yet (a launch too new to be listed, a Meteora graduate on a custom config): its
 * pools are among the accounts of its own latest transactions (getProgramAccounts is refused on the free RPC). Answers,
 * found or not, are kept a minute.
 */
async function discoverSolanaPools(address: string): Promise<string[]> {
  const hit = discovered.get(address);
  if (hit && Date.now() - hit.at < 60_000) return hit.pools;
  const pools: string[] = [];
  const sigs = ((await solanaRpc('getSignaturesForAddress', [address, { limit: 3 }])) ?? []) as { signature: string }[];
  const keys = new Set<string>();
  for (const { signature } of sigs) {
    const tx = await solanaRpc('getTransaction', [signature, { encoding: 'json', maxSupportedTransactionVersion: 1 }]).catch(() => null);
    for (const k of [...(tx?.transaction?.message?.accountKeys ?? []), ...(tx?.meta?.loadedAddresses?.writable ?? []), ...(tx?.meta?.loadedAddresses?.readonly ?? [])]) keys.add(String(k));
  }
  const list = [...keys];
  const mint = fromBase58(address);
  for (let i = 0; i < list.length; i += 10) {
    const batch = list.slice(i, i + 10);
    const accts = await accounts(batch).catch(() => []);
    for (let j = 0; j < batch.length; j++) {
      const shape = POOL_SHAPES[accts[j]?.owner];
      const b = shape && bytesOf(accts[j]);
      if (!shape || !b || (shape.size && b.length !== shape.size)) continue;
      if (shape.mintAt.some((o) => b.length >= o + 32 && b.subarray(o, o + 32).every((x, k) => x === mint[k]))) pools.push(batch[j]);
    }
  }
  discovered.set(address, { at: Date.now(), pools });
  return pools;
}

// ── BSC / RH launchpad curves and Uniswap v4 pools ────────────────────────────────────────────────────────────────────
const EVM_STABLES: Record<string, string[]> = {
  bsc: ['0x55d398326f99059ff775485246999027b3197955', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', '0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d'],
  robinhood: [],
};
const evmUsdCache = new Map<string, { at: number; usd: number; decimals: number }>();
/** USD price and decimals of a BSC / RH token a curve or pool is quoted in (stablecoins at $1; others from DexScreener). */
async function evmQuote(chain: PriceChain, token: string): Promise<{ usd: number; decimals: number } | null> {
  const key = `${chain}:${token}`;
  const hit = evmUsdCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit;
  const dec = await ethCall(chain, token, '0x313ce567').catch(() => null);
  const decimals = dec ? Number(word(dec, 0)) : 18;
  let usd = EVM_STABLES[chain]?.includes(token) ? 1 : 0;
  if (!usd) {
    const pairs = await getJson(`https://api.dexscreener.com/tokens/v1/${NETWORK[chain].ds}/${token}`).catch(() => []);
    const best = (Array.isArray(pairs) ? pairs : []).filter((p: any) => same(chain, p.baseToken?.address ?? '', token)).sort((a: any, b: any) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0];
    usd = n(best?.priceUsd);
  }
  if (!(usd > 0)) return hit ?? null;
  const out = { at: Date.now(), usd, decimals };
  evmUsdCache.set(key, out);
  return out;
}

/** A curve's or v4 pool's raw virtual reserves as a reading in BNB / ETH (a token quote is valued in the chain's coin). */
async function curveReading(chain: PriceChain, s: CurveState, tokenDec: number, nUsd: number, supply: number, dex: string, pair: string): Promise<Reading | null> {
  const q = s.quote && s.quote !== NETWORK[chain].wrapped ? await evmQuote(chain, s.quote) : { usd: nUsd, decimals: 18 };
  if (!q || s.quoteReserve <= 0n || s.tokenReserve <= 0n) return null;
  const solReserve = (Number(s.quoteReserve) / 10 ** q.decimals) * (q.usd / nUsd);
  return reading({ solReserve, tokenReserve: Number(s.tokenReserve) / 10 ** tokenDec }, nUsd, supply, 'chain-pool', dex, pair);
}

const notCurve = new Map<string, number>();
/**
 * The coin's launchpad curve, read from the chain: four.meme (BSC), flap.sh (BSC, RH), Pons v2 (RH). A flap.sh coin that
 * graduated is read from its DEX pool (the portal names it). Coins that are on none of them are remembered 10 min.
 */
export async function evmCurve(chain: PriceChain, address: string, nUsd: number, supply: number): Promise<Reading | null> {
  const key = `${chain}:${address}`;
  if (Date.now() - (notCurve.get(key) ?? 0) < 600_000) return null;
  const a = address.toLowerCase();
  const portal = FLAP.portal[chain];
  const [four, flap, ponsCurve, ponsFactory] = await Promise.all([
    chain === 'bsc' ? ethCall(chain, FOUR_MEME.manager, FOUR_MEME.tokenInfos + padAddress(a)).catch(() => null) : null,
    // V7: V5's fields, then the tax rate [12] and the DEX pool [13]
    portal ? ethCall(chain, portal, FLAP.getTokenV7 + padAddress(a)).catch(() => null) : null,
    chain === 'robinhood' ? ethCall(chain, a, PONS.curve).catch(() => null) : null,
    chain === 'robinhood' ? ethCall(chain, a, PONS.launchFactory).catch(() => null) : null,
  ]);
  const fourState = fourMemeCurve(words(four), a);
  if (fourState) return curveReading(chain, fourState, 18, nUsd, supply, 'four-meme', FOUR_MEME.manager);
  // graduated four.meme coins: their PancakeSwap pool, asked of the factory (listings can lag; seen: a ZEC-quoted coin
  // DexScreener still showed only on its finished curve)
  const graduatedQuote = fourMemeGraduated(words(four), a);
  if (graduatedQuote !== undefined) {
    const pair = asAddress(words(await ethCall(chain, PANCAKE_V2.factory, PANCAKE_V2.getPair + padAddress(a) + padAddress(graduatedQuote ?? NETWORK[chain].wrapped)).catch(() => null))[0] ?? 0n);
    if (!/^0x0{40}$/.test(pair)) {
      const r = await evmPool(chain, pair, a, nUsd, 'pancakeswap_v2', supply).catch(() => null);
      if (r) return r;
    }
  }
  const v7 = words(flap);
  const flapState = flapCurve(v7);
  const taxBps = v7.length > 12 && v7[12] < 10_000n ? Number(v7[12]) : 0; // flap.sh coins can tax buys and sells (seen: 10%)
  const withTax = (r: Reading | null) => (r && taxBps ? { ...r, taxBps } : r);
  if (flapState?.status === 4 && portal) {
    const pool = v7.length > 13 ? asAddress(v7[13]) : null;
    if (pool && !/^0x0{40}$/.test(pool)) return withTax(await evmPool(chain, pool, a, nUsd, 'flap-dex', supply));
  } else if (flapState && portal) {
    return withTax(await curveReading(chain, flapState, 18, nUsd, supply, 'flapsh', portal));
  }
  const curve = ponsCurve ? asAddress(words(ponsCurve)[0] ?? 0n) : null;
  const factory = ponsFactory ? asAddress(words(ponsFactory)[0] ?? 0n) : null;
  if (curve && !/^0x0{40}$/.test(curve) && curve !== factory) {
    const [res, nativeQuote, pairToken, graduated] = await Promise.all(
      [PONS.getReserves, PONS.isNativeQuote, PONS.pairToken, PONS.graduated].map((sel) => ethCall(chain, curve, sel).catch(() => null)),
    );
    const [q, t] = words(res);
    if (q && t && words(graduated)[0] !== 1n) {
      const quote = words(nativeQuote)[0] === 1n ? null : pairToken ? asAddress(words(pairToken)[0] ?? 0n) : null;
      return curveReading(chain, { quote, quoteReserve: q, tokenReserve: t }, 18, nUsd, supply, 'pons', curve);
    }
  }
  notCurve.set(key, Date.now());
  return null;
}

const v4Keys = new Map<string, { currency0: string; currency1: string } | null>();

const v4Found = new Map<string, { at: number; ids: string[] }>();
/**
 * A coin's Uniswap v4 pools from the PoolManager's Initialize events (the coin as either currency), oldest first (the
 * launch or graduation pool comes first; anyone can add empty pools after it: seen 6-9 per coin), kept
 * a minute. Finds a pool before any listing does (seen: Pons v2 curves graduate into a v4 pool DexScreener lists later),
 * and seeds each pool's two tokens, which PositionManager doesn't always know.
 */
async function v4PoolsFromLogs(chain: PriceChain, address: string): Promise<string[]> {
  const v4 = chain === 'robinhood' ? UNISWAP_V4.robinhood : null;
  if (!v4) return [];
  const key = `${chain}:${address}`;
  const hit = v4Found.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.ids;
  const head = await rpcJson(EVM_RPC[chain]!, { jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] });
  const from = '0x' + Math.max(0, Number(head?.result ?? 0) - UNISWAP_V4.initializeLookback).toString(16);
  const coin = '0x' + pad(address);
  const logs = (await Promise.all([[UNISWAP_V4.initializeTopic, null, coin], [UNISWAP_V4.initializeTopic, null, null, coin]].map((topics) =>
    rpcJson(EVM_RPC[chain]!, { jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [{ address: v4.poolManager, fromBlock: from, toBlock: 'latest', topics }] })
      .then((d) => (Array.isArray(d?.result) ? d.result : [])).catch(() => []),
  ))).flat() as { topics: string[]; blockNumber: string }[];
  const ids = logs.sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber)).map((l) => {
    v4Keys.set(l.topics[1], { currency0: addressOf(l.topics[2]), currency1: addressOf(l.topics[3]) });
    return l.topics[1];
  });
  v4Found.set(key, { at: Date.now(), ids });
  return ids;
}
const tokenDecimals = new Map<string, number>();
/** A Uniswap v4 pool on RH, read through Uniswap's StateView: price from slot0, depth from the active range's liquidity. */
export async function v4Pool(
  chain: PriceChain, poolId: string, address: string, nUsd: number, supply: number, listedTokens?: [string, string],
): Promise<Reading | null> {
  const v4 = chain === 'robinhood' ? UNISWAP_V4.robinhood : null;
  if (!v4 || !/^0x[0-9a-fA-F]{64}$/.test(poolId)) return null;
  const id = poolId.slice(2).toLowerCase();
  if (!v4Keys.get(poolId)) {
    const k = words(await ethCall(chain, v4.positionManager, UNISWAP_V4.poolKeys + id.slice(0, 50).padEnd(64, '0')).catch(() => null));
    // PositionManager only knows pools someone minted a position in through it; a launchpad that adds liquidity with
    // its own contract (seen: Long.xyz, quoted in DJT) leaves zeros, so take the two tokens from the listing (sorted)
    const fromListing = listedTokens && listedTokens.every((t) => EVM_ADDRESS.test(t))
      ? [...listedTokens].map((t) => t.toLowerCase()).sort() : null;
    v4Keys.set(poolId, k.length >= 2 && (k[0] || k[1]) ? { currency0: asAddress(k[0]), currency1: asAddress(k[1]) }
      : fromListing ? { currency0: fromListing[0], currency1: fromListing[1] } : null);
  }
  const keys = v4Keys.get(poolId);
  if (!keys) return null;
  const tk = `${chain}:${address}`;
  if (!tokenDecimals.has(tk)) {
    const d = await ethCall(chain, address, '0x313ce567').catch(() => null);
    tokenDecimals.set(tk, d ? Number(word(d, 0)) : 18);
  }
  const [slot0, liq] = await Promise.all([ethCall(chain, v4.stateView, UNISWAP_V4.getSlot0 + id), ethCall(chain, v4.stateView, UNISWAP_V4.getLiquidity + id)]);
  const s = v4Reserves(words(slot0)[0] ?? 0n, words(liq)[0] ?? 0n, keys.currency0, keys.currency1, address);
  return s ? curveReading(chain, s, tokenDecimals.get(tk)!, nUsd, supply, 'uniswap-v4', poolId) : null;
}

/** lift.fun (RH) coins before any listing: the launchpad's API names their Uniswap v4 pool. */
async function liftPool(address: string): Promise<string | null> {
  const d = await getJson(`https://api.lift.fun/api/v1/tokens/${address}?chain=robinhood`);
  const id = String(d?.pool_id ?? d?.data?.pool_id ?? '');
  return /^0x[0-9a-fA-F]{64}$/.test(id) ? id : null;
}
