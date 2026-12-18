// Holder and safety stats for the coin on screen, from free public sources:
//   SOL: RugCheck's token report (holders, top holders with insiders flagged, dev holding, mint / freeze authority,
//        transfer tax, LP locked or burned)
//   BSC / RH: GoPlus token security (holders, top holders, dev holding, mintable, tax, honeypot, pausing / blacklist,
//        LP locked or burned)
//   every chain: DexScreener's paid-listing check ("Dex Paid")
// SOL holders, Top 10, Dev, bundlers, snipers and fresh wallets: computed from the chain by our token-stats function
// (Helius), live; phishing is a terminal-only label with no public definition and is not shown.
// Pools, AMMs and lockers are left out of "Top 10", like the terminals do: they aren't holders who can dump.
import type { Chain } from '@trench/shared';
import type { HolderStats } from '../../../supabase/functions/_shared/holders.ts';
import { fromBase58, isOnCurve } from '../../../supabase/functions/_shared/solana.ts';
import * as api from './api.ts';

export type Health = 'good' | 'bad' | 'neutral';
export type Stat = { label: string; value: string; health: Health; title?: string };

const GOPLUS_CHAIN: Partial<Record<Chain, string>> = { bsc: '56', robinhood: '4663' };
const pct = (n: number) => `${n.toFixed(n > 0 && n < 10 ? 2 : 1)}%`;
const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
// above these, a share is shown red (a few wallets able to dump on everyone else)
const TOP10_MAX = 20;
const DEV_MAX = 5;
const INSIDERS_MAX = 10;
const TAX_MAX = 5;
const BUNDLER_MAX = 10;
const SNIPER_MAX = 10;
const FRESH_MAX = 10;

async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}`);
  return r.json();
}

const yesNo = (bad: boolean, label: string, title: string): Stat => ({ label, value: bad ? 'Yes' : 'No', health: bad ? 'bad' : 'good', title });

/** Holder stats computed from the chain on our server (token-stats, Helius): live, and the only source of bundlers,
 * snipers and fresh wallets. Null when unavailable (not configured, rate-limited): RugCheck's figures are used then. */
async function chainStats(address: string): Promise<HolderStats | null> {
  if (!api.supabase) return null;
  const { data, error } = await api.supabase.functions.invoke('token-stats', { body: { chain: 'solana', address } });
  return error || !data || typeof data.holders !== 'number' ? null : (data as HolderStats);
}

/** The Solana card from RugCheck's report and, when our server has them, live holder stats from the chain. */
function solana(rc: any, live: HolderStats | null): Stat[] {
  const pools = new Set<string>((rc.markets ?? []).map((m: any) => String(m.pubkey)));
  for (const [k, v] of Object.entries((rc.knownAccounts ?? {}) as Record<string, { type?: string }>)) {
    if (v?.type === 'AMM' || v?.type === 'LOCKER') pools.add(k);
  }
  // a wallet is an ordinary key; pools, launch curves and lockers are program-owned addresses (off the ed25519 curve),
  // so they are left out even when RugCheck doesn't name them (seen: Top 10 at 85% instead of ~5%)
  const wallet = (owner: unknown) => {
    try {
      return typeof owner === 'string' && isOnCurve(fromBase58(owner));
    } catch {
      return false;
    }
  };
  const people = (rc.topHolders ?? []).filter((h: any) => !pools.has(h.owner) && !pools.has(h.address) && wallet(h.owner));
  const top10 = people.slice(0, 10).reduce((s: number, h: any) => s + n(h.pct), 0);
  const insiders = people.filter((h: any) => h.insider).reduce((s: number, h: any) => s + n(h.pct), 0);
  const supply = n(rc.token?.supply);
  const dev = supply > 0 ? (n(rc.creatorBalance) / supply) * 100 : 0;
  const tax = n(rc.transferFee?.pct);
  const lp = (rc.markets ?? []).map((m: any) => n(m.lp?.lpLockedPct)).sort((a: number, b: number) => b - a)[0];
  // live from the chain when our server has it; RugCheck's (minutes old) otherwise
  const t10 = live ? live.top10Pct : top10;
  const devPct = live?.devPct ?? dev;
  const holders = live ? `${live.holders.toLocaleString('en')}${live.holdersCapped ? '+' : ''}` : n(rc.totalHolders).toLocaleString('en');
  const from = live ? ' (live from the chain)' : ' (RugCheck)';
  const extra: Stat[] = [];
  if (live?.bundlerPct != null) extra.push({ label: 'Bundlers', value: pct(live.bundlerPct), health: live.bundlerPct > BUNDLER_MAX ? 'bad' : 'good', title: 'Still held by wallets that bought in the block the coin was created in' });
  if (live?.sniperPct != null) extra.push({ label: 'Snipers', value: pct(live.sniperPct), health: live.sniperPct > SNIPER_MAX ? 'bad' : 'good', title: 'Still held by wallets that bought in the first few blocks after launch' });
  if (live?.freshPct != null) extra.push({ label: 'Fresh wallets', value: pct(live.freshPct), health: live.freshPct > FRESH_MAX ? 'bad' : 'good', title: 'Held by top wallets whose first activity was less than a day ago' });
  return [
    { label: 'Top 10', value: pct(t10), health: t10 > TOP10_MAX ? 'bad' : 'good', title: 'Share held by the 10 largest wallets (pools and lockers left out)' + from },
    { label: 'Dev', value: pct(devPct), health: devPct > DEV_MAX ? 'bad' : 'good', title: "Share still in the creator's wallet" + from },
    { label: 'Holders', value: holders, health: 'neutral', title: 'Wallets holding the coin' + from },
    ...extra,
    { label: 'Insiders', value: pct(insiders), health: insiders > INSIDERS_MAX ? 'bad' : 'good', title: 'Top wallets RugCheck links to the same insider network' },
    yesNo(Boolean(rc.mintAuthority), 'Mint auth', 'Can the creator print more coins?'),
    yesNo(Boolean(rc.freezeAuthority), 'Freeze auth', "Can the creator freeze holders' coins?"),
    { label: 'Tax', value: pct(tax), health: tax > TAX_MAX ? 'bad' : 'good', title: 'Fee taken on every transfer' },
    lp == null
      ? { label: 'LP burned', value: 'Curve', health: 'neutral', title: 'Still on its launch curve: no pool to pull yet' }
      : { label: 'LP burned', value: pct(lp), health: lp >= 90 ? 'good' : 'bad', title: 'Share of pool liquidity burned or locked (so it cannot be pulled)' },
  ];
}

async function evm(chain: Chain, address: string, pools: Set<string>): Promise<Stat[]> {
  const id = GOPLUS_CHAIN[chain];
  if (!id) return [];
  const d = await getJson(`https://api.gopluslabs.io/api/v1/token_security/${id}?contract_addresses=${address}`);
  const g = (Object.values(d?.result ?? {})[0] ?? {}) as any;
  return goplusStats(g, pools);
}

const unknown = (title: string, label: string): Stat => ({ label, value: '–', health: 'neutral', title: `${title} (not known yet)` });
const has = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * GoPlus's token record as Token info stats. A field it doesn't have shows "–", never 0 or "No": a coin too new for
 * GoPlus showed "Holders 0, Top 10 0.0%, Dev 0.0%, Honeypot No" as if checked (seen on fresh BSC and RH coins).
 */
export function goplusStats(g: any, pools: Set<string>): Stat[] {
  // contracts (launchpad curves like four.meme's, pools, lockers) aren't holders who can dump
  const all = g.holders ?? [];
  const people = all.filter((h: any) => !pools.has(String(h.address).toLowerCase()) && !h.is_locked && Number(h.is_contract) !== 1);
  const top10 = people.slice(0, 10).reduce((s: number, h: any) => s + n(h.percent) * 100, 0);
  const dev = n(g.creator_percent) * 100;
  const tax = Math.max(n(g.buy_tax), n(g.sell_tax)) * 100;
  const lpAll = (g.lp_holders ?? []).reduce((s: number, h: any) => s + n(h.percent) * 100, 0);
  const burnt = (g.lp_holders ?? []).filter((h: any) => h.is_locked || /^0x0{36}dead$|^0x0{40}$/i.test(String(h.address))).reduce((s: number, h: any) => s + n(h.percent) * 100, 0);
  const yn = (v: unknown, yes: boolean, label: string, title: string) => (has(v) ? yesNo(yes, label, title) : unknown(title, label));
  const stats: Stat[] = [
    people.length
      ? { label: 'Top 10', value: pct(top10), health: top10 > TOP10_MAX ? 'bad' : 'good', title: 'Share held by the 10 largest wallets (pools and locks left out)' }
      : unknown('Share held by the 10 largest wallets', 'Top 10'), // none listed, or every listed holder is a pool / contract
    has(g.creator_percent)
      ? { label: 'Dev', value: pct(dev), health: dev > DEV_MAX ? 'bad' : 'good', title: "Share still in the creator's wallet" }
      : unknown("Share still in the creator's wallet", 'Dev'),
    has(g.holder_count) && n(g.holder_count) > 0
      ? { label: 'Holders', value: n(g.holder_count).toLocaleString('en'), health: 'neutral', title: 'Wallets holding the coin' }
      : unknown('Wallets holding the coin', 'Holders'),
    yn(g.is_honeypot, g.is_honeypot === '1', 'Honeypot', 'Can holders be blocked from selling?'),
    yn(g.is_mintable, g.is_mintable === '1', 'Mintable', 'Can the owner print more coins?'),
    yn(g.transfer_pausable ?? g.is_blacklisted, g.transfer_pausable === '1' || g.is_blacklisted === '1', 'Freeze', 'Can the owner pause transfers or blacklist holders?'),
    has(g.buy_tax) || has(g.sell_tax)
      ? { label: 'Tax', value: pct(tax), health: tax > TAX_MAX ? 'bad' : 'good', title: 'Highest of the buy and sell tax' }
      : unknown('Highest of the buy and sell tax', 'Tax'),
  ];
  // LP shares only mean something for a pool whose LP is a token GoPlus can count: Uniswap v3 / v4 positions are NFTs
  // (`NFT_list`) whose holder address doesn't say whether they're locked, which showed a red "0%" on every RH coin
  const nftPositions = (g.lp_holders ?? []).some((h: any) => Array.isArray(h.NFT_list) && h.NFT_list.length);
  if (lpAll >= 50 && !nftPositions) stats.push({ label: 'LP burned', value: pct(burnt), health: burnt >= 90 ? 'good' : 'bad', title: 'Share of pool liquidity burned or locked (so it cannot be pulled)' });
  return stats;
}

/** DexScreener's paid profile / listing for this coin. */
async function dexPaid(chain: Chain, address: string): Promise<Stat> {
  const d = await getJson(`https://api.dexscreener.com/orders/v1/${chain}/${address}`);
  const paid = (d?.orders ?? []).some((o: any) => o?.status === 'approved');
  return { label: 'Dex Paid', value: paid ? 'Paid' : 'Unpaid', health: paid ? 'good' : 'bad', title: 'Has the team paid for a DexScreener profile?' };
}

/** A card in two steps: `early` as soon as the fast public sources answer (Solana: RugCheck, ~1 s), `full` once our
 * live chain stats are in too (a coin's first request can take a few seconds). On BSC / RH both are the same. */
export type Safety = { early: Promise<Stat[]>; full: Promise<Stat[]> };

const cache = new Map<string, { at: number; safety: Safety }>();

/** Stats for a coin, cached 5 s: the panel refreshes them after trades on the coin (and every 30 s); the server keeps
 * its own 10 s per-coin copy, so trades on a busy coin don't multiply calls. */
export function tokenSafety(chain: Chain, address: string, poolAddresses: string[] = []): Safety {
  const key = `${chain}:${address}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5_000) return hit.safety;
  const pools = new Set(poolAddresses.map((a) => a.toLowerCase()));
  const paid = dexPaid(chain, address).catch(() => null);
  const withPaid = async (s: Stat[]) => {
    const p = await paid;
    return p ? [...s, p] : s;
  };
  let safety: Safety;
  if (chain === 'solana') {
    const rc = getJson(`https://api.rugcheck.xyz/v1/tokens/${address}/report`).catch(() => ({}));
    const live = chainStats(address).catch(() => null);
    safety = {
      early: rc.then((r) => withPaid(solana(r, null))),
      full: Promise.all([rc, live]).then(([r, l]) => withPaid(solana(r, l))),
    };
  } else {
    const full = evm(chain, address, pools).catch(() => [] as Stat[]).then(withPaid);
    safety = { early: full, full };
  }
  cache.set(key, { at: Date.now(), safety });
  return safety;
}

/** Live stats that came back without bundlers, snipers or fresh wallets (our server answers a coin's first request
 * before those are done): worth asking again shortly. */
export const missingLive = (chain: Chain, stats: Stat[]) => chain === 'solana' && !stats.some((s) => s.label === 'Fresh wallets');
