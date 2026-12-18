// The local paper wallet: chrome.storage.local + a Web Lock, so the side panel and the background
// order checker (separate contexts of the same extension) never overwrite each other's writes.
import type { Chain } from '@trench/shared';
import { latencyMs, type Speed } from '../../../supabase/functions/_shared/fill.ts';
import { CHAINS } from './chains.ts';
import {
  applyTrade, emptyState, migrate, orderHit, posKey, precheck, repairMcap, simulateFill, triggerMcap, triggerProblem,
  type Order, type OrderKind, type Side, type Trade, type Via, type WalletState,
} from './ledger.ts';
import * as api from './api.ts';
import { fetchMarket, fetchMarkets, withLive, type Market } from './market.ts';

const KEY = 'trench.paper';

export async function load(): Promise<WalletState> {
  const got = (await chrome.storage.local.get(KEY)) as Record<string, unknown>;
  return migrate(got[KEY]);
}

/** Read-modify-write under one lock shared by every extension context. */
async function mutate<T>(fn: (s: WalletState) => T): Promise<T> {
  return navigator.locks.request(KEY, async () => {
    const s = await load();
    const result = fn(s);
    await chrome.storage.local.set({ [KEY]: s });
    return result;
  });
}

/** Fires in every open extension page whenever the wallet changes (including fills from the background). */
export function onChange(cb: (s: WalletState) => void) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) cb(migrate(changes[KEY].newValue));
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const meta = (m: Market) => ({ chain: m.chain, address: m.address, symbol: m.symbol, name: m.name, image: m.image });

export type OrderInput = {
  market: Market;
  side: Side;
  /** buy: native to spend */
  amount?: number;
  /** sell: % of the position (1–100) */
  pct?: number;
  via?: Via;
  speed?: Speed;
  slippageBps?: number;
};

/**
 * Market order, like a real swap: quote at `market`, wait the speed's latency, re-read the live pool, then fill
 * (or fail on slippage / pool cap). Rejected up front (nothing recorded) if the balance or position can't cover it.
 */
export async function placeOrder(input: OrderInput): Promise<Trade> {
  const { market: ref, side } = input;
  const s0 = await load();
  const speed = input.speed ?? s0.settings.speed;
  const slippageBps = input.slippageBps ?? s0.settings.slippageBps;
  const held = s0.positions[posKey(ref.chain, ref.address)]?.qty ?? 0;
  const amount = side === 'buy' ? input.amount ?? 0 : (held * Math.min(100, input.pct ?? 0)) / 100;
  const early = precheck(s0, ref.chain, side, amount, ref.address, speed);
  if (early) throw new Error(early);

  const latency = latencyMs(speed);
  await sleep(latency);
  // the API can be slow or rate-limited: then fill at the newest price we already have (live ticks laid over the quote)
  const live = (await fetchMarket(ref.chain, ref.address, true).catch(() => null)) ?? withLive(ref);

  const filled = await mutate((s) => {
    // the balance or position may have changed while the order was in flight (another fill, the background)
    const position = s.positions[posKey(ref.chain, ref.address)]?.qty ?? 0;
    const finalAmount = side === 'buy' ? amount : Math.min(amount, position);
    const late = precheck(s, ref.chain, side, finalAmount, ref.address, speed);
    if (late) throw new Error(late);
    const pool = live ?? ref;
    const fill = live
      ? simulateFill({ ...ref.pool, decimals: 0 }, { ...live.pool, decimals: 0 }, { chain: ref.chain, side, amount: finalAmount, speed, maxSlippageBps: slippageBps, position })
      : ({ status: 'failed_no_liquidity', qtyDelta: 0, cashDelta: 0, platformFee: 0, networkFee: 0, impactBps: 0, slippageBps: 0 } as const);
    const trade: Trade = {
      ...meta(ref),
      id: `ext-${crypto.randomUUID()}`,
      ts: Date.now(),
      side,
      via: input.via ?? 'market',
      speed,
      amount: finalAmount,
      ...fill,
      latencyMs: latency,
      priceUsd: pool.priceUsd,
      nativeUsd: pool.nativeUsd,
      mcapUsd: pool.drained ? 0 : pool.context.mcap_usd, // a rugged coin is worth ~nothing
      dex: pool.context.dex,
      pair: pool.context.pair,
      synced: false,
    };
    applyTrade(s, trade, { pool: pool.pool, mcapUsd: pool.context.mcap_usd });
    return trade;
  });
  void syncTrades().catch(console.error); // straight to the profile while the market still matches
  return filled;
}

/** Refusals from before the site recorded trades as filled: those trades are sent again. */
const RETRY_ONCE = new Set(['stale', 'mcap_mismatch', 'amount_mismatch', 'no_server_price', 'network']);

/**
 * Puts every filled trade the site doesn't have yet on the profile, exactly as filled here: oldest first, so a coin's
 * buys always arrive before its sells. Network errors and rate limits stop the pass (order matters) and it resumes on
 * the next call. Safe to run from several contexts at once: the server keys each trade by its id.
 */
export async function syncTrades(): Promise<void> {
  if (!api.configured) return;
  await navigator.locks.request(`${KEY}.sync`, { ifAvailable: true }, async (lock) => {
    if (!lock || !(await api.session())) return;
    const due = (await load()).trades
      .filter((t) => t.status === 'filled' && !t.synced && t.mcapUsd != null && (!t.syncError || RETRY_ONCE.has(t.syncError)))
      .sort((a, b) => a.ts - b.ts);
    for (const t of due) {
      const r = await api.recordTrade(t);
      if (!r.ok && r.retry) break;
      await mutate((s) => {
        const x = s.trades.find((y) => y.id === t.id);
        if (x) Object.assign(x, r.ok ? { synced: true, syncError: undefined } : { syncError: r.error });
      });
    }
  });
}

export type NewOrder = { market: Market; kind: OrderKind; targetMcap: number; amount?: number; pct?: number };

export function addOrder(o: NewOrder): Promise<Order> {
  const current = o.market.context.mcap_usd ?? 0;
  const side: Side = o.kind === 'limit' ? 'buy' : 'sell';
  return mutate((s) => {
    if (side === 'buy' && !((o.amount ?? 0) > 0)) throw new Error('Enter an amount');
    if (side === 'buy' && (o.amount ?? 0) > s.balances[o.market.chain]) throw new Error(`Not enough ${CHAINS[o.market.chain].native}`);
    if (side === 'sell' && !((s.positions[posKey(o.market.chain, o.market.address)]?.qty ?? 0) > 0)) throw new Error("You don't hold this token");
    if (side === 'sell' && !((o.pct ?? 0) > 0)) throw new Error('Choose how much to sell');
    const problem = triggerProblem(o.kind as 'limit' | 'tp' | 'sl', o.targetMcap, current);
    if (problem) throw new Error(problem);
    const order: Order = {
      ...meta(o.market),
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      kind: o.kind,
      side,
      targetMcap: o.targetMcap,
      dir: o.kind === 'tp' ? 'above' : 'below', // a limit buy waits for the price to drop to it (checked above)
      amount: side === 'buy' ? o.amount : undefined,
      pct: side === 'sell' ? Math.min(100, o.pct ?? 100) : undefined,
      status: 'open',
    };
    s.orders.unshift(order);
    if (s.orders.length > 500) s.orders.length = 500;
    return order;
  });
}

export const cancelOrder = (id: string) =>
  mutate((s) => {
    const o = s.orders.find((x) => x.id === id);
    if (o?.status === 'open') Object.assign(o, { status: 'cancelled', closedAt: Date.now() });
  });

/**
 * Fires open limit / TP / SL orders whose trigger was crossed. Safe to call from any context: one runner at a time.
 * With `at` (a live tick's market), checks only that coin's orders at that tick: a wick between two polls still fires.
 */
export async function checkOrders(at?: Market): Promise<void> {
  await navigator.locks.request(`${KEY}.orders`, { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    const open = (await load()).orders.filter((o) => o.status === 'open' && (!at || (o.chain === at.chain && o.address === at.address)));
    if (!open.length) return;
    const markets = at ? new Map([[`${at.chain}:${at.address}`, at]]) : await fetchMarkets(open);
    for (const o of open) {
      const m = markets.get(`${o.chain}:${o.address}`);
      if (!m || !orderHit(o, triggerMcap(o.side, m))) continue;
      // the order may have been cancelled (or its position closed) since we read it
      if ((await load()).orders.find((x) => x.id === o.id)?.status !== 'open') continue;
      let result: { tradeId?: string; error?: string; ok: boolean };
      try {
        const t = await placeOrder({ market: m, side: o.side, amount: o.amount, pct: o.pct, via: o.kind });
        result = { tradeId: t.id, ok: t.status === 'filled', error: t.status === 'filled' ? undefined : t.status };
      } catch (e) {
        result = { ok: false, error: (e as Error).message };
      }
      await mutate((s) => {
        const x = s.orders.find((y) => y.id === o.id);
        if (x) Object.assign(x, { status: result.ok ? 'filled' : 'failed', closedAt: Date.now(), tradeId: result.tradeId, error: result.error });
      });
    }
  });
}

/** The coin's supply as the market reads it (market cap ÷ price), or 0 when it has no price. */
const supplyOf = (m: Market) => (!m.drained && m.priceUsd > 0 && (m.context.mcap_usd ?? 0) > 0 ? m.context.mcap_usd! / m.priceUsd : 0);

/** Re-derives the market caps of this coin's fills that were priced with the wrong supply (see repairMcap). */
export async function repairCoin(m: Market): Promise<void> {
  const supply = supplyOf(m);
  const mine = (t: Trade) => t.chain === m.chain && t.address === m.address;
  if (!supply || !(await load()).trades.some((t) => mine(t) && repairMcap(t, supply) !== t)) return;
  await mutate((s) => void (s.trades = s.trades.map((t) => (mine(t) ? repairMcap(t, supply) : t))));
}

/** Refreshes open positions' prices and pools, for portfolio value and exit value. */
export async function markPositions(): Promise<void> {
  const open = Object.values((await load()).positions).filter((p) => p.qty > 0);
  if (!open.length) return;
  const markets = await fetchMarkets(open, 10_000); // the panel's 3 s polls and the streams keep most of these fresh
  if (!markets.size) return;
  await mutate((s) => {
    for (const p of Object.values(s.positions)) {
      const m = markets.get(`${p.chain}:${p.address}`);
      if (!m) continue;
      Object.assign(p, { lastPriceUsd: m.priceUsd, lastNativeUsd: m.nativeUsd, lastMcapUsd: m.context.mcap_usd ?? undefined, lastPool: m.pool });
      if (!p.image && m.image) p.image = m.image;
    }
  });
  for (const m of markets.values()) await repairCoin(m); // fills priced with the wrong supply
}

export const deposit = (chain: Chain, amount: number) =>
  mutate((s) => {
    if (!(amount > 0) || amount > 1e9) throw new Error('Enter an amount');
    s.balances[chain] += amount;
    s.start[chain] += amount; // top-ups are not profit
  });

/** Wipes balances, positions, trades and orders. Settings are kept. */
export const reset = (start?: Partial<Record<Chain, number>>) =>
  mutate((s) => {
    const fresh = emptyState();
    for (const c of Object.keys(fresh.balances) as Chain[]) {
      const v = start?.[c];
      if (v != null && v >= 0 && v <= 1e9) fresh.balances[c] = fresh.start[c] = v;
    }
    Object.assign(s, { ...fresh, settings: s.settings });
  });

export const updateSettings = (patch: Partial<WalletState['settings']>) => mutate((s) => void Object.assign(s.settings, patch));
