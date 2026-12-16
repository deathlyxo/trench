// POST /functions/v1/token-stats { chain, address }: Solana holder stats from the chain for the extension's Token info
// card (_shared/holders.ts). Uses Helius (secret HELIUS_API_KEY, set with `npx supabase secrets set`), which the free
// public RPC blocks. One computation per coin is shared by everyone viewing it: the parts that move with every trade
// (holders, Top 10, Dev, current bundler / sniper holdings) are recomputed at most every 10 s, the launch's first buyers
// once per 10 minutes, a wallet's freshness once per 10 minutes, so the free Helius quota goes a long way.
import { computeStats, earlyBuyers, holdersOf, isFresh, makeRpc, pumpCreator, topWallets, type HolderStats } from '../_shared/holders.ts';

const KEY = Deno.env.get('HELIUS_API_KEY') ?? '';
const rpc = KEY ? makeRpc(`https://mainnet.helius-rpc.com/?api-key=${KEY}`) : null;
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });

type Early = Awaited<ReturnType<typeof earlyBuyers>>;
const statsCache = new Map<string, { at: number; stats: Promise<HolderStats> }>();
const earlyCache = new Map<string, { at: number; early: Promise<Early> }>();
const creatorCache = new Map<string, Promise<string | null>>();
const freshCache = new Map<string, { at: number; fresh: Promise<boolean> }>();
const STATS_MS = 10_000;
const SLOW_MS = 600_000;

function early(mint: string): Promise<Early> {
  const hit = earlyCache.get(mint);
  if (hit && Date.now() - hit.at < SLOW_MS) return hit.early;
  const p = earlyBuyers(rpc!, mint).catch(() => null);
  earlyCache.set(mint, { at: Date.now(), early: p });
  return p;
}

function fresh(owner: string): Promise<boolean> {
  const hit = freshCache.get(owner);
  if (hit && Date.now() - hit.at < SLOW_MS) return hit.fresh;
  const p = isFresh(rpc!, owner).catch(() => false);
  freshCache.set(owner, { at: Date.now(), fresh: p });
  return p;
}

async function compute(mint: string): Promise<HolderStats> {
  let creator = creatorCache.get(mint);
  if (!creator) creatorCache.set(mint, (creator = pumpCreator(rpc!, mint).catch(() => null)));
  const [supply, holders, first, dev] = await Promise.all([rpc!('getTokenSupply', [mint]), holdersOf(rpc!, mint), early(mint), creator]);
  const top = topWallets(holders.byOwner);
  const flags = await Promise.all(top.map(fresh));
  const freshOwners = new Set(top.filter((_, i) => flags[i]));
  return computeStats(BigInt(supply?.value?.amount ?? 0), holders.byOwner, holders.capped, dev, first, freshOwners);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!rpc) return json({ error: 'not_configured' }, 503);
  const body = await req.json().catch(() => null);
  if (body?.chain !== 'solana' || typeof body.address !== 'string' || !MINT.test(body.address)) return json({ error: 'unsupported' }, 400);
  const mint = body.address as string;
  const hit = statsCache.get(mint);
  let stats = hit && Date.now() - hit.at < STATS_MS ? hit.stats : null;
  if (!stats) {
    stats = compute(mint);
    statsCache.set(mint, { at: Date.now(), stats });
    stats.catch(() => statsCache.delete(mint)); // a failed run is not cached
  }
  try {
    return json(await stats);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    console.error('token-stats', mint, detail);
    return json({ error: 'unavailable', detail: detail.slice(0, 200) }, 502);
  }
});
