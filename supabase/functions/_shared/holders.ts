// Solana holder stats computed from the chain, for the extension's Token info card (served by token-stats).
// Needs an RPC with the calls the free PublicNode endpoint blocks (getProgramAccounts, deep history): Helius.
//
//   Holders / Top 10 / Dev   every token account of the coin; pools, curves and lockers (program-owned addresses, off the
//                            ed25519 curve) are not holders. Dev = the pump.fun curve's creator wallet.
//   Bundlers                 current holdings of wallets that bought in the block the coin was created in
//   Snipers                  current holdings of wallets that bought in the next few blocks
//   Fresh wallets            current holdings of top wallets with almost no history before buying (first activity < 1 day ago)
// Our own definitions: close to what the terminals show, not their exact (unpublished) formulas.
import { PUMP_PROGRAM, fromBase58, fromBase64, isOnCurve, base58, pumpCurveAddress } from './solana.ts';

export type Rpc = (method: string, params: unknown) => Promise<any>;

/**
 * Helius's free plan allows ~10 requests a second: stay under it and wait out a refusal instead of failing. Background
 * work (launch buyers, wallet freshness) gets at most BACKGROUND_PER_SECOND of them, so the calls an answer is waiting
 * for always have room (one coin's launch-buyer search held a second coin's first answer up for seconds).
 */
const PER_SECOND = 8;
const BACKGROUND_PER_SECOND = 5;
const recent: number[] = [];
async function slot(background: boolean) {
  for (;;) {
    const now = Date.now();
    while (recent.length && now - recent[0]! >= 1000) recent.shift();
    if (recent.length < (background ? BACKGROUND_PER_SECOND : PER_SECOND)) {
      recent.push(now);
      return;
    }
    await new Promise((r) => setTimeout(r, 1000 - (now - recent[0]!) + 5));
  }
}

export function makeRpc(url: string, opts: { background?: boolean } = {}): Rpc {
  return async (method, params) => {
    for (let attempt = 0; ; attempt++) {
      await slot(Boolean(opts.background));
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(15_000),
      });
      if (r.status === 429 && attempt < 3) {
        await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
        continue;
      }
      const d = await r.json().catch(() => null);
      if (!d) throw new Error(`${method}: HTTP ${r.status}`);
      if (d.error) throw new Error(`${method}: ${d.error.message ?? 'rpc error'}`);
      return d.result;
    }
  };
}

// Holders are keyed by the owner's 32 bytes as hex: converting every owner to base58 (or testing every one for being a
// wallet) is too slow for a coin with ~17,000 holders on the free Edge Function CPU budget. Only the few owners a stat
// needs (the largest, the creator, the early buyers) are converted or tested.
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const hexOf = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += HEX[b[i]!];
  return s;
};
const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
/** The map key for an owner address. */
export const ownerKey = (owner: string) => hexOf(fromBase58(owner));
const keyIsWallet = (k: string) => isOnCurve(fromHex(k));
const keyToAddress = (k: string) => base58(fromHex(k));

export const isWallet = (owner: unknown) => {
  try {
    return typeof owner === 'string' && isOnCurve(fromBase58(owner));
  } catch {
    return false;
  }
};

/** Snipers: bought within this many blocks after the creation block (~1.2 s). */
export const SNIPER_SLOTS = 3;
/** Fresh wallet: its first activity on chain was less than this long before now. */
export const FRESH_MS = 24 * 3600_000;
/** How many of the largest wallets are checked for being fresh (one history lookup each). */
export const FRESH_SAMPLE = 20;

/**
 * Every wallet holding the coin right now (balance above zero), summed per owner: one getProgramAccounts call on the
 * coin's token program, fetching only each account's owner and amount (all 16,788 accounts of a busy coin: ~200 ms).
 * "Holders" means current holders; RugCheck's larger count includes every account that ever held the coin.
 */
export async function holdersOf(rpc: Rpc, mint: string): Promise<{ byOwner: Map<string, bigint>; capped: boolean }> {
  // Helius's token-account index, looked up by mint and paged by cursor: only this coin's accounts. (The plain
  // getProgramAccounts is refused for coins with many holders; its paged V2 scans the whole token program and can
  // return empty pages before reaching a small coin.) At most HOLDER_PAGES pages: a coin past that shows "N+" holders.
  const byOwner = new Map<string, bigint>();
  let cursor: string | undefined;
  let page = 0;
  let more = false;
  do {
    const res: any = await rpc('getTokenAccounts', { mint, limit: HOLDER_PAGE_SIZE, ...(cursor ? { cursor } : {}), options: { showZeroBalance: false } });
    const list: { owner?: string; amount?: number | string }[] = res?.token_accounts ?? [];
    for (const a of list) {
      if (typeof a.owner !== 'string') continue;
      const amount = BigInt(a.amount ?? 0);
      if (amount === 0n) continue;
      const owner = ownerKey(a.owner);
      byOwner.set(owner, (byOwner.get(owner) ?? 0n) + amount);
    }
    cursor = typeof res?.cursor === 'string' && res.cursor ? res.cursor : undefined;
    more = Boolean(cursor) && list.length === HOLDER_PAGE_SIZE;
  } while (more && ++page < HOLDER_PAGES);
  return { byOwner, capped: more };
}
const HOLDER_PAGE_SIZE = 1000;
const HOLDER_PAGES = 15;

/** The coin's first buyers and the block each first bought in, from its oldest transactions. Null if too old to reach. */
export async function earlyBuyers(rpc: Rpc, mint: string, maxPages = 30, sample = 30): Promise<{ creationSlot: number; buyers: Map<string, number> } | null> {
  let first: { signature: string; slot: number }[] = [];
  // Helius can list a coin's history oldest first, which reaches the launch of busy coins in one call
  const asc = await rpc('getTransactionsForAddress', [mint, { transactionDetails: 'signatures', sortOrder: 'asc', limit: sample }]).catch(() => null);
  const ascList: { signature?: string; slot?: number }[] = Array.isArray(asc?.data) ? asc.data : [];
  if (ascList.length && ascList.every((x) => typeof x.signature === 'string' && typeof x.slot === 'number')) {
    first = ascList as { signature: string; slot: number }[];
    return fromFirst(rpc, mint, first);
  }
  let before: string | undefined;
  let oldest: { signature: string; slot: number }[] = [];
  for (let page = 0; page < maxPages; page++) {
    const sigs: { signature: string; slot: number }[] = (await rpc('getSignaturesForAddress', [mint, { limit: 1000, ...(before ? { before } : {}) }])) ?? [];
    if (!sigs.length) break;
    oldest = sigs;
    before = sigs[sigs.length - 1]!.signature;
    if (sigs.length < 1000) {
      before = undefined;
      break;
    }
  }
  if (before || !oldest.length) return null; // more history than we page through: the launch is out of reach
  first = oldest.slice(-sample).reverse(); // oldest first
  return fromFirst(rpc, mint, first);
}

/** Buyers in the coin's first transactions (oldest first) and the block each first bought in. */
async function fromFirst(rpc: Rpc, mint: string, first: { signature: string; slot: number }[]): Promise<{ creationSlot: number; buyers: Map<string, number> }> {
  const creationSlot = first[0]!.slot;
  const buyers = new Map<string, number>();
  const txs = await Promise.all(first.map((s) => rpc('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]).catch(() => null)));
  for (const tx of txs) {
    if (!tx?.meta || tx.meta.err) continue;
    const pre = new Map<number, bigint>((tx.meta.preTokenBalances ?? []).filter((b: any) => b.mint === mint).map((b: any) => [b.accountIndex, BigInt(b.uiTokenAmount?.amount ?? 0)]));
    for (const b of tx.meta.postTokenBalances ?? []) {
      if (b.mint !== mint || !isWallet(b.owner)) continue;
      const gained = BigInt(b.uiTokenAmount?.amount ?? 0) - (pre.get(b.accountIndex) ?? 0n);
      if (gained > 0n && !buyers.has(b.owner)) buyers.set(b.owner, tx.slot);
    }
  }
  return { creationSlot, buyers };
}

/** pump.fun coins: the creator wallet stored in the bonding curve account (@49), or null for other coins. */
export async function pumpCreator(rpc: Rpc, mint: string): Promise<string | null> {
  const v = (await rpc('getAccountInfo', [await pumpCurveAddress(mint), { encoding: 'base64' }]))?.value;
  if (v?.owner !== PUMP_PROGRAM) return null;
  const b = fromBase64(v.data?.[0] ?? '');
  return b.length >= 81 ? base58(b.subarray(49, 81)) : null;
}

/** Is this wallet new: its very first transaction (within its last `limit`) was less than FRESH_MS ago? */
export async function isFresh(rpc: Rpc, owner: string, now = Date.now(), limit = 50): Promise<boolean> {
  const sigs: { blockTime?: number }[] = (await rpc('getSignaturesForAddress', [owner, { limit }])) ?? [];
  if (sigs.length >= limit) return false; // plenty of history
  const first = sigs[sigs.length - 1]?.blockTime;
  return first != null && now - first * 1000 < FRESH_MS;
}

export type HolderStats = {
  holders: number;
  /** more holders than we count (the number is a floor) */
  holdersCapped: boolean;
  top10Pct: number;
  devPct: number | null;
  bundlerPct: number | null;
  sniperPct: number | null;
  freshPct: number | null;
  at: number;
};

const share = (amount: bigint, supply: bigint) => (supply > 0n ? Number((amount * 1_000_000n) / supply) / 10_000 : 0);
const sumOf = (owners: Iterable<string>, byOwner: Map<string, bigint>) => {
  let s = 0n;
  for (const o of owners) s += byOwner.get(ownerKey(o)) ?? 0n;
  return s;
};
const largestFirst = (byOwner: Map<string, bigint>) => [...byOwner].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));

/** The n largest real wallets (keys), testing owners largest first and only until n are found. */
function largestWallets(sorted: [string, bigint][], n: number): [string, bigint][] {
  const out: [string, bigint][] = [];
  for (const e of sorted) {
    if (out.length >= n) break;
    if (keyIsWallet(e[0])) out.push(e);
  }
  return out;
}

/** Pure: the stats from the raw pieces (tested). byOwner is keyed by ownerKey(); creator, buyers, fresh are addresses. */
export function computeStats(
  supply: bigint,
  byOwner: Map<string, bigint>,
  capped: boolean,
  creator: string | null,
  early: { creationSlot: number; buyers: Map<string, number> } | null,
  fresh: Set<string> | null,
  now = Date.now(),
): HolderStats {
  const top10 = largestWallets(largestFirst(byOwner), 10).reduce((s, [, a]) => s + a, 0n);
  let bundlerPct: number | null = null;
  let sniperPct: number | null = null;
  if (early) {
    const inBlock = [...early.buyers].filter(([, slot]) => slot === early.creationSlot).map(([o]) => o);
    const soon = [...early.buyers].filter(([, slot]) => slot > early.creationSlot && slot <= early.creationSlot + SNIPER_SLOTS).map(([o]) => o);
    bundlerPct = share(sumOf(inBlock, byOwner), supply);
    sniperPct = share(sumOf(soon, byOwner), supply);
  }
  return {
    holders: byOwner.size,
    holdersCapped: capped,
    top10Pct: share(top10, supply),
    devPct: creator ? share(byOwner.get(ownerKey(creator)) ?? 0n, supply) : null,
    bundlerPct,
    sniperPct,
    freshPct: fresh ? share(sumOf(fresh, byOwner), supply) : null,
    at: now,
  };
}

/** The largest wallets' addresses, for the fresh-wallet check. */
export function topWallets(byOwner: Map<string, bigint>, n = FRESH_SAMPLE): string[] {
  return largestWallets(largestFirst(byOwner), n).map(([k]) => keyToAddress(k));
}
