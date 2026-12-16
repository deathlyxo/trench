// Holder and safety stats for the coin on screen, from free public sources:
//   SOL: RugCheck's token report (holders, top holders with insiders flagged, dev holding, mint / freeze authority,
//        transfer tax, LP locked or burned)
//   BSC / RH: GoPlus token security (holders, top holders, dev holding, mintable, tax, honeypot, pausing / blacklist,
//        LP locked or burned)
//   every chain: DexScreener's paid-listing check ("Dex Paid")
// Snipers, bundlers, phishing and fresh-wallet shares are the terminals' own wallet analytics: no free source has them.
// Pools, AMMs and lockers are left out of "Top 10", like the terminals do: they aren't holders who can dump.
import type { Chain } from '@trench/shared';
import { fromBase58, isOnCurve } from '../../../supabase/functions/_shared/solana.ts';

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

async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}`);
  return r.json();
}

const yesNo = (bad: boolean, label: string, title: string): Stat => ({ label, value: bad ? 'Yes' : 'No', health: bad ? 'bad' : 'good', title });

async function solana(address: string): Promise<Stat[]> {
  const rc = await getJson(`https://api.rugcheck.xyz/v1/tokens/${address}/report`);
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
  return [
    { label: 'Top 10', value: pct(top10), health: top10 > TOP10_MAX ? 'bad' : 'good', title: 'Share held by the 10 largest wallets (pools and lockers left out)' },
    { label: 'Dev', value: pct(dev), health: dev > DEV_MAX ? 'bad' : 'good', title: "Share still in the creator's wallet" },
    { label: 'Holders', value: n(rc.totalHolders).toLocaleString('en'), health: 'neutral' },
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
  // contracts (launchpad curves like four.meme's, pools, lockers) aren't holders who can dump
  const people = (g.holders ?? []).filter((h: any) => !pools.has(String(h.address).toLowerCase()) && !h.is_locked && Number(h.is_contract) !== 1);
  const top10 = people.slice(0, 10).reduce((s: number, h: any) => s + n(h.percent) * 100, 0);
  const dev = n(g.creator_percent) * 100;
  const tax = Math.max(n(g.buy_tax), n(g.sell_tax)) * 100;
  const burnt = (g.lp_holders ?? []).filter((h: any) => h.is_locked || /^0x0{36}dead$|^0x0{40}$/i.test(String(h.address))).reduce((s: number, h: any) => s + n(h.percent) * 100, 0);
  const stats: Stat[] = [
    { label: 'Top 10', value: pct(top10), health: top10 > TOP10_MAX ? 'bad' : 'good', title: 'Share held by the 10 largest wallets (pools and locks left out)' },
    { label: 'Dev', value: pct(dev), health: dev > DEV_MAX ? 'bad' : 'good', title: "Share still in the creator's wallet" },
    { label: 'Holders', value: n(g.holder_count).toLocaleString('en'), health: 'neutral' },
    yesNo(g.is_honeypot === '1', 'Honeypot', 'Can holders be blocked from selling?'),
    yesNo(g.is_mintable === '1', 'Mintable', 'Can the owner print more coins?'),
    yesNo(g.transfer_pausable === '1' || g.is_blacklisted === '1', 'Freeze', 'Can the owner pause transfers or blacklist holders?'),
    { label: 'Tax', value: pct(tax), health: tax > TAX_MAX ? 'bad' : 'good', title: 'Highest of the buy and sell tax' },
  ];
  if ((g.lp_holders ?? []).length) stats.push({ label: 'LP burned', value: pct(burnt), health: burnt >= 90 ? 'good' : 'bad', title: 'Share of pool liquidity burned or locked (so it cannot be pulled)' });
  return stats;
}

/** DexScreener's paid profile / listing for this coin. */
async function dexPaid(chain: Chain, address: string): Promise<Stat> {
  const d = await getJson(`https://api.dexscreener.com/orders/v1/${chain}/${address}`);
  const paid = (d?.orders ?? []).some((o: any) => o?.status === 'approved');
  return { label: 'Dex Paid', value: paid ? 'Paid' : 'Unpaid', health: paid ? 'good' : 'bad', title: 'Has the team paid for a DexScreener profile?' };
}

const cache = new Map<string, { at: number; stats: Promise<Stat[]> }>();

/** Stats for a coin, cached 30 s (the panel refreshes them every 30 s; these APIs are rate-limited). */
export function tokenSafety(chain: Chain, address: string, poolAddresses: string[] = []): Promise<Stat[]> {
  const key = `${chain}:${address}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.stats;
  const pools = new Set(poolAddresses.map((a) => a.toLowerCase()));
  const stats = Promise.all([
    (chain === 'solana' ? solana(address) : evm(chain, address, pools)).catch(() => [] as Stat[]),
    dexPaid(chain, address).catch(() => null),
  ]).then(([s, paid]) => (paid ? [...s, paid] : s));
  cache.set(key, { at: Date.now(), stats });
  return stats;
}
