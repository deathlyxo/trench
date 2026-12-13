// Market data from free sources: DexScreener (pool, price, context) and Solana RPC (mint safety, decimals).
import type { Pool } from './fill.ts';

const WSOL = 'So11111111111111111111111111111111111111112';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export type Market = {
  pool: Omit<Pool, 'decimals'>;
  priceUsd: number;
  symbol: string;
  name: string;
  context: Record<string, number | string | null>;
};

type DexPair = {
  dexId?: string;
  pairAddress?: string;
  baseToken?: { address?: string; symbol?: string; name?: string };
  quoteToken?: { address?: string };
  priceUsd?: string;
  liquidity?: { usd?: number; base?: number; quote?: number };
  marketCap?: number;
  fdv?: number;
  pairCreatedAt?: number;
  priceChange?: { m5?: number; h1?: number };
  txns?: { m5?: { buys?: number; sells?: number } };
  volume?: { h1?: number };
};

/** Picks the deepest token/SOL pool from a DexScreener /tokens/v1 response. Untrusted input: validate everything. */
export function marketFromDexScreener(pairs: unknown, mint: string, now = Date.now()): Market | null {
  if (!Array.isArray(pairs)) return null;
  const best = (pairs as DexPair[])
    .filter(
      (p) =>
        p?.baseToken?.address === mint &&
        p.quoteToken?.address === WSOL &&
        Number(p.liquidity?.base) > 0 &&
        Number(p.liquidity?.quote) > 0 &&
        Number(p.priceUsd) > 0,
    )
    .sort((a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0))[0];
  if (!best) return null;

  return {
    pool: { solReserve: Number(best.liquidity!.quote), tokenReserve: Number(best.liquidity!.base) },
    priceUsd: Number(best.priceUsd),
    // token names are attacker-controlled: stored and shown as plain text only, never as HTML
    symbol: String(best.baseToken?.symbol ?? '').slice(0, 32),
    name: String(best.baseToken?.name ?? '').slice(0, 64),
    context: {
      mcap_usd: num(best.marketCap ?? best.fdv),
      liq_usd: num(best.liquidity?.usd),
      age_s: best.pairCreatedAt ? Math.max(0, Math.round((now - best.pairCreatedAt) / 1000)) : null,
      chg_m5_pct: num(best.priceChange?.m5),
      chg_h1_pct: num(best.priceChange?.h1),
      buys_m5: num(best.txns?.m5?.buys),
      sells_m5: num(best.txns?.m5?.sells),
      vol_h1_usd: num(best.volume?.h1),
      dex: String(best.dexId ?? '').slice(0, 32),
      pair: String(best.pairAddress ?? '').slice(0, 64),
    },
  };
}

export type MintSafety = {
  decimals: number;
  mint_authority: boolean;
  freeze_authority: boolean;
  transfer_hook: boolean;
  permanent_delegate: boolean;
  transfer_fee_bps: number;
  /** true if the dev could stop holders selling: sells fail and the position is valued at 0 */
  sell_blocked: boolean;
};

/** Reads a getAccountInfo(jsonParsed) result for a mint. */
export function mintSafetyFromRpc(result: unknown): MintSafety | null {
  const value = (result as { value?: { owner?: string; data?: { parsed?: { type?: string; info?: Record<string, unknown> } } } })?.value;
  const info = value?.data?.parsed?.info;
  if (!value || value.data?.parsed?.type !== 'mint' || !info) return null;
  if (value.owner !== TOKEN_PROGRAM && value.owner !== TOKEN_2022_PROGRAM) return null;
  const decimals = Number(info.decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) return null;

  const ext = (name: string) =>
    ((info.extensions as { extension?: string; state?: Record<string, unknown> }[] | undefined) ?? []).find(
      (e) => e.extension === name,
    )?.state;
  const transfer_hook = Boolean(ext('transferHook')?.programId);
  const permanent_delegate = Boolean(ext('permanentDelegate')?.delegate);
  const feeState = ext('transferFeeConfig') as { newerTransferFee?: { transferFeeBasisPoints?: number } } | undefined;
  const freeze_authority = info.freezeAuthority != null;

  return {
    decimals,
    mint_authority: info.mintAuthority != null,
    freeze_authority,
    transfer_hook,
    permanent_delegate,
    transfer_fee_bps: Number(feeState?.newerTransferFee?.transferFeeBasisPoints ?? 0),
    sell_blocked: freeze_authority || transfer_hook || permanent_delegate,
  };
}

// ── I/O (not unit-tested; thin wrappers) ───────────────────────────────────

const cache = new Map<string, { at: number; market: Market | null }>();

/** DexScreener free API (~300 req/min shared by all users), so cache 2 s unless the caller needs a fresh read. */
export async function fetchMarket(mint: string, fresh = false): Promise<Market | null> {
  const hit = cache.get(mint);
  if (!fresh && hit && Date.now() - hit.at < 2000) return hit.market;
  const res = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${mint}`, {
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`dexscreener ${res.status}`);
  const market = marketFromDexScreener(await res.json(), mint);
  cache.set(mint, { at: Date.now(), market });
  return market;
}

export async function fetchMintSafety(rpcUrl: string, mint: string): Promise<MintSafety | null> {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [mint, { encoding: 'jsonParsed' }] }),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`rpc ${res.status}`);
  return mintSafetyFromRpc((await res.json()).result);
}

function num(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
