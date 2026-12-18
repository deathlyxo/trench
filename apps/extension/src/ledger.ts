// Local paper ledger: pure state + fill maths, no I/O, so it is unit-tested.
// Same rules as the server (supabase/functions/_shared/fill.ts): constant-product fills that can't be gamed by
// splitting orders, 1% platform fee, 10% pool cap, failed-slippage transactions still pay the network fee.
// Amounts are floats in UI units (native coin, whole tokens). Every trade keeps an idempotency key and a
// `synced` flag so it can be replayed into the HQ ledger once the site is live.
import type { Chain } from '@trench/shared';
import { MAX_POOL_SHARE, PLATFORM_FEE_BPS, swapOut, type Pool, type Speed } from '../../../supabase/functions/_shared/fill.ts';
import { CHAINS } from './chains.ts';

export const SCHEMA = 1;
export const PLATFORM_FEE = Number(PLATFORM_FEE_BPS) / 10_000;

export type Side = 'buy' | 'sell';
export type Via = 'market' | 'quick' | 'limit' | 'tp' | 'sl';
export type TradeStatus = 'filled' | 'failed_slippage' | 'failed_pool_cap' | 'failed_no_liquidity' | 'failed_insufficient';

export type TokenMeta = { chain: Chain; address: string; symbol: string; name: string; image: string };

export type Position = TokenMeta & {
  qty: number;
  /** native spent on what is still held (average cost), fees included */
  cost: number;
  realised: number;
  bought: number;
  sold: number;
  buys: number;
  sells: number;
  openedAt: number;
  closedAt?: number;
  lastPriceUsd?: number;
  lastNativeUsd?: number;
  lastMcapUsd?: number;
  /** pool at last mark, for exit value */
  lastPool?: { solReserve: number; tokenReserve: number; taxBps?: number };
};

export type Trade = TokenMeta & {
  /** idempotency key, also the id the HQ ledger will receive */
  id: string;
  ts: number;
  side: Side;
  status: TradeStatus;
  via: Via;
  speed: Speed;
  /** buy: native to spend; sell: tokens to sell */
  amount: number;
  qtyDelta: number;
  cashDelta: number;
  platformFee: number;
  networkFee: number;
  impactBps: number;
  slippageBps: number;
  latencyMs: number;
  priceUsd: number;
  nativeUsd: number;
  mcapUsd: number | null;
  /** the pool the fill was priced from (sent to the server so it can read the same pool on chain) */
  dex?: string;
  pair?: string;
  /** buys: none; sells: realised P&L in native */
  pnl?: number;
  synced: boolean;
  /** why record-trade refused it (shown as "not on profile"); unset while not tried or still retrying */
  syncError?: string;
};

export type OrderKind = 'limit' | 'tp' | 'sl';
export type Order = TokenMeta & {
  id: string;
  createdAt: number;
  kind: OrderKind;
  side: Side;
  /** fires when market cap crosses this (USD) */
  targetMcap: number;
  dir: 'below' | 'above';
  /** buy: native to spend */
  amount?: number;
  /** sell: % of the position */
  pct?: number;
  status: 'open' | 'filled' | 'failed' | 'cancelled';
  closedAt?: number;
  tradeId?: string;
  error?: string;
};

export type Settings = {
  slippageBps: number;
  speed: Speed;
  presets: Record<Chain, number[]>;
  sellPresets: number[];
  /** chain shown when no token page is open */
  homeChain: Chain;
  /** money shown in the chain's coin (SOL, BNB, ETH) or in USD; click any value in the panel to switch */
  unit: 'native' | 'usd';
  /** draw average buy / sell market-cap lines on Axiom, GMGN and Padre charts */
  chartLines: boolean;
  /** which trade box the panel shows */
  mode: 'instant' | 'advanced';
  instant: InstantSettings;
};

/** One Instant Trade preset: four one-click buttons plus the slippage and speed they trade with. */
export type InstantPreset = { values: number[]; slippageBps: number; speed: Speed };
export type InstantSettings = {
  /** P1–P3 buy presets per chain (native amounts differ per chain) */
  buy: Record<Chain, InstantPreset[]>;
  /** P1–P3 sell presets (% of the position) */
  sell: InstantPreset[];
  activeBuy: number;
  activeSell: number;
};

const SOL_BUY_PRESETS = [[0.01, 0.1, 0.5, 1], [0.25, 0.5, 1, 2], [1, 2, 3, 5]];
const PRESET_TRADING: Pick<InstantPreset, 'slippageBps' | 'speed'>[] = [
  { slippageBps: 1500, speed: 'fast' },
  { slippageBps: 2500, speed: 'turbo' },
  { slippageBps: 1000, speed: 'normal' },
];
/** Round to 2 significant digits so scaled presets read like 0.0013, not 0.0012987. */
const sig2 = (n: number) => Number(n.toPrecision(2));

export function defaultInstant(): InstantSettings {
  const buy = perChain((c) =>
    SOL_BUY_PRESETS.map((vals, i) => ({
      // scale SOL amounts by each chain's starting balance so presets mean the same share of the wallet
      values: vals.map((v) => sig2((v * CHAINS[c].start) / CHAINS.solana.start)),
      ...PRESET_TRADING[i],
    })),
  );
  const sell = [[10, 25, 50, 100], [25, 50, 75, 100], [5, 10, 20, 50]].map((values, i) => ({ values, ...PRESET_TRADING[i] }));
  return { buy, sell, activeBuy: 0, activeSell: 0 };
}

export type WalletState = {
  schema: number;
  createdAt: number;
  balances: Record<Chain, number>;
  start: Record<Chain, number>;
  positions: Record<string, Position>;
  trades: Trade[];
  orders: Order[];
  settings: Settings;
};

const CHAIN_IDS = Object.keys(CHAINS) as Chain[];
const perChain = <T>(f: (c: Chain) => T) => Object.fromEntries(CHAIN_IDS.map((c) => [c, f(c)])) as Record<Chain, T>;

export function emptyState(now = Date.now()): WalletState {
  return {
    schema: SCHEMA,
    createdAt: now,
    balances: perChain((c) => CHAINS[c].start),
    start: perChain((c) => CHAINS[c].start),
    positions: {},
    trades: [],
    orders: [],
    settings: { slippageBps: 1500, speed: 'fast', presets: perChain((c) => CHAINS[c].presets.slice()), sellPresets: [25, 50, 75, 100], homeChain: 'solana', unit: 'usd', chartLines: true, mode: 'instant', instant: defaultInstant() },
  };
}

/** Loads saved state, filling in anything added since it was written (new chains, new settings). */
/**
 * A fill whose recorded price is over 10x away from what it actually paid per token came from a broken DexScreener
 * price (a decimals mix-up, fixed in marketFromPairs): rescale its price and market cap to what it paid. Fees and
 * price impact never move a fill that far, so correct trades are left as they are.
 */
export function repairTrade(t: Trade): Trade {
  if (t.status !== 'filled' || !t.qtyDelta || !t.cashDelta || !(t.priceUsd > 0) || !(t.nativeUsd > 0) || !(t.mcapUsd! > 0)) return t;
  const paid = (Math.abs(t.cashDelta) / Math.abs(t.qtyDelta)) * t.nativeUsd;
  const r = paid / t.priceUsd;
  return r > 10 || r < 0.1 ? { ...t, priceUsd: paid, mcapUsd: t.mcapUsd! * r } : t;
}

/**
 * A fill priced with the wrong supply (before 18 Dec 2026 the reader took DexScreener's "circulating" guess: 208M of a 1B
 * BSC coin, market caps 4.8x low): its market cap is re-derived from what it paid per token, before fees, times the
 * coin's supply now. Price impact is capped by the 10% pool rule, so a 1.5x gap is never a correct fill.
 */
export function repairMcap(t: Trade, supply: number): Trade {
  if (t.status !== 'filled' || !(t.mcapUsd! > 0) || !t.qtyDelta || !(t.nativeUsd > 0) || !(supply > 0)) return t;
  const gross = t.side === 'buy' ? t.amount - t.platformFee : t.cashDelta + t.platformFee + t.networkFee;
  if (!(gross > 0)) return t;
  const paid = (gross / Math.abs(t.qtyDelta)) * t.nativeUsd;
  const r = (paid * supply) / t.mcapUsd!;
  return r > 1.5 || r < 1 / 1.5 ? { ...t, priceUsd: paid, mcapUsd: paid * supply } : t;
}

export function migrate(saved: unknown, now = Date.now()): WalletState {
  const d = emptyState(now);
  const s = saved as Partial<WalletState> | null;
  if (!s || typeof s !== 'object' || s.schema !== SCHEMA) return d;
  return {
    ...d,
    ...s,
    balances: { ...d.balances, ...s.balances },
    start: { ...d.start, ...s.start },
    settings: {
      ...d.settings,
      ...s.settings,
      presets: { ...d.settings.presets, ...s.settings?.presets },
      instant: {
        ...d.settings.instant,
        ...s.settings?.instant,
        buy: { ...d.settings.instant.buy, ...s.settings?.instant?.buy },
      },
    },
    positions: s.positions ?? {},
    trades: (s.trades ?? []).map(repairTrade),
    orders: s.orders ?? [],
  };
}

export const posKey = (chain: Chain, address: string) => `${chain}:${address}`;

export type FillRequest = {
  chain: Chain;
  side: Side;
  amount: number;
  speed: Speed;
  maxSlippageBps: number;
  /** tokens already held (sells: the position; buys: counts toward cumulative impact and the pool cap) */
  position: number;
};

export type FillResult = Pick<Trade, 'status' | 'qtyDelta' | 'cashDelta' | 'platformFee' | 'networkFee' | 'impactBps' | 'slippageBps'>;

/**
 * @param ref  pool when the order was placed (the user's quote)
 * @param live pool after the simulated latency (what actually fills)
 */
export function simulateFill(ref: Pool, live: Pool, req: FillRequest): FillResult {
  const network = CHAINS[req.chain].baseFee + CHAINS[req.chain].priority[req.speed];
  const none: FillResult = { status: 'failed_no_liquidity', qtyDelta: 0, cashDelta: 0, platformFee: 0, networkFee: 0, impactBps: 0, slippageBps: 0 };
  if (!(req.amount > 0) || !(live.solReserve > 0 && live.tokenReserve > 0 && ref.solReserve > 0 && ref.tokenReserve > 0)) return none;

  const fee = req.side === 'buy' ? req.amount * PLATFORM_FEE : 0;
  // the coin's own tax (flap.sh: up to 10%) comes off what goes in: the coin on a buy, the proceeds on a sell
  const keep = 1 - Math.min(0.99, (live.taxBps ?? 0) / 10_000);
  const amountIn = req.side === 'buy' ? (req.amount - fee) * keep : req.amount;
  const out = (p: Pool) => swapOut(p, req.side, amountIn, req.position) * (req.side === 'sell' ? keep : 1);
  const expected = out(ref);
  const got = out(live);
  const slippageBps = expected > 0 ? Math.round(((expected - got) / expected) * 10_000) : 0;

  if (req.side === 'buy' && req.position + got > live.tokenReserve * MAX_POOL_SHARE) {
    return { ...none, status: 'failed_pool_cap', slippageBps };
  }
  if (got <= 0 || got < expected * (1 - req.maxSlippageBps / 10_000)) {
    return { ...none, status: 'failed_slippage', cashDelta: -network, networkFee: network, slippageBps };
  }
  const spot = req.side === 'buy' ? live.tokenReserve / live.solReserve : live.solReserve / live.tokenReserve;
  const impactBps = Math.round((1 - got / amountIn / spot) * 10_000);

  if (req.side === 'buy') {
    return { status: 'filled', qtyDelta: got, cashDelta: -(req.amount + network), platformFee: fee, networkFee: network, impactBps, slippageBps };
  }
  const sellFee = got * PLATFORM_FEE;
  return { status: 'filled', qtyDelta: -req.amount, cashDelta: got - sellFee - network, platformFee: sellFee, networkFee: network, impactBps, slippageBps };
}

/** Quote for the panel (no latency, no slippage): what the order would return right now. */
export function quote(pool: Pool, chain: Chain, side: Side, amount: number, position: number, speed: Speed) {
  const r = simulateFill(pool, pool, { chain, side, amount, speed, maxSlippageBps: 10_000, position });
  return { ...r, out: side === 'buy' ? r.qtyDelta : r.cashDelta };
}

/** What selling the whole position would return now, after fees (native). */
export function exitValue(pool: Pool, chain: Chain, qty: number, speed: Speed): number {
  if (!(qty > 0)) return 0;
  return Math.max(0, quote(pool, chain, 'sell', qty, qty, speed).cashDelta);
}

/** Checks done before any "sending" (a real terminal refuses these up front, nothing charged). */
export function precheck(s: WalletState, chain: Chain, side: Side, amount: number, address: string, speed: Speed): string | null {
  if (!(amount > 0)) return 'Enter an amount';
  const network = CHAINS[chain].baseFee + CHAINS[chain].priority[speed];
  if (side === 'buy' && amount + network > s.balances[chain] + 1e-12) return `Not enough ${CHAINS[chain].native}`;
  if (side === 'sell') {
    const p = s.positions[posKey(chain, address)];
    if (!p || p.qty <= 0) return "You don't hold this token";
    if (s.balances[chain] < network) return `Not enough ${CHAINS[chain].native} for the network fee`;
  }
  return null;
}

/** Applies a finished fill (or a failed one that paid fees) to the state. Mutates and returns `s`. */
export function applyTrade(s: WalletState, trade: Trade, mark?: { pool: Position['lastPool']; mcapUsd: number | null }): WalletState {
  s.balances[trade.chain] += trade.cashDelta;
  if (trade.status === 'filled') {
    const key = posKey(trade.chain, trade.address);
    const p: Position = s.positions[key] ?? {
      chain: trade.chain, address: trade.address, symbol: trade.symbol, name: trade.name, image: trade.image,
      qty: 0, cost: 0, realised: 0, bought: 0, sold: 0, buys: 0, sells: 0, openedAt: trade.ts,
    };
    Object.assign(p, { symbol: trade.symbol, name: trade.name, image: trade.image || p.image });
    if (trade.side === 'buy') {
      if (p.qty <= 0) { p.openedAt = trade.ts; delete p.closedAt; }
      p.qty += trade.qtyDelta;
      p.cost += -trade.cashDelta;
      p.bought += -trade.cashDelta;
      p.buys++;
    } else {
      const sold = -trade.qtyDelta;
      const frac = p.qty > 0 ? Math.min(1, sold / p.qty) : 1;
      const basis = p.cost * frac;
      trade.pnl = trade.cashDelta - basis;
      p.realised += trade.pnl;
      p.sold += trade.cashDelta;
      p.cost -= basis;
      p.qty -= sold;
      p.sells++;
      if (frac >= 0.999999 || p.qty <= (p.qty + sold) * 1e-9) {
        p.qty = 0;
        p.cost = 0;
        p.closedAt = trade.ts;
        // a closed position cancels its remaining take-profit / stop-loss orders
        for (const o of s.orders) {
          if (o.status === 'open' && o.side === 'sell' && o.chain === trade.chain && o.address === trade.address) {
            o.status = 'cancelled';
            o.closedAt = trade.ts;
          }
        }
      }
    }
    p.lastPriceUsd = trade.priceUsd;
    p.lastNativeUsd = trade.nativeUsd;
    if (mark) { p.lastPool = mark.pool; p.lastMcapUsd = mark.mcapUsd ?? undefined; }
    s.positions[key] = p;
  }
  s.trades.unshift(trade);
  if (s.trades.length > 2000) s.trades.length = 2000;
  return s;
}

/**
 * The market cap a fill actually executed at: the market cap before it, scaled by what it paid (or got) per token over
 * the spot price. Price impact and the coin's own tax are in; our fee isn't. A 2 SOL buy into a thin curve fills ~10%
 * above the market cap shown when it was placed: terminals show your entry where you actually paid, and so do we.
 * The recorded mcapUsd stays the market cap before the fill (what the server checks against its own reading).
 */
export function filledMcap(t: Trade): number | null {
  if (!(t.mcapUsd! > 0) || !(t.priceUsd > 0) || !(t.nativeUsd > 0) || !t.qtyDelta) return t.mcapUsd ?? null;
  const native = t.side === 'buy' ? t.amount - t.platformFee : t.cashDelta + t.platformFee + t.networkFee;
  if (!(native > 0)) return t.mcapUsd;
  const paid = (native / Math.abs(t.qtyDelta)) * t.nativeUsd;
  return t.mcapUsd! * (paid / t.priceUsd);
}

export type AvgPrices = { buyUsd: number | null; sellUsd: number | null; buyMcap: number | null; sellMcap: number | null; buys: number; sells: number };

/**
 * Average execution price (and market cap) of the buys and sells in the current position, weighted by tokens.
 * "Current" = since the position was last opened, so an old closed round trip doesn't skew the lines.
 * Fees are left out: the lines mark where on the chart the fills happened (at the price each paid, impact included).
 */
export function avgPrices(s: WalletState, chain: Chain, address: string): AvgPrices {
  const p = s.positions[posKey(chain, address)];
  const out: AvgPrices = { buyUsd: null, sellUsd: null, buyMcap: null, sellMcap: null, buys: 0, sells: 0 };
  if (!p) return out;
  // market cap is averaged only over fills that recorded one, so a missing value can't drag the line down
  let bq = 0, bUsd = 0, bMc = 0, bMq = 0, sq = 0, sUsd = 0, sMc = 0, sMq = 0;
  for (const t of s.trades) {
    if (t.chain !== chain || t.address !== address || t.status !== 'filled' || t.ts < p.openedAt) continue;
    if (t.side === 'buy') {
      const q = t.qtyDelta;
      bq += q;
      bUsd += (t.amount - t.platformFee) * t.nativeUsd;
      const mc = filledMcap(t);
      if (mc) { bMc += mc * q; bMq += q; }
      out.buys++;
    } else {
      const q = -t.qtyDelta;
      sq += q;
      sUsd += (t.cashDelta + t.platformFee + t.networkFee) * t.nativeUsd;
      const mc = filledMcap(t);
      if (mc) { sMc += mc * q; sMq += q; }
      out.sells++;
    }
  }
  if (bq > 0) Object.assign(out, { buyUsd: bUsd / bq, buyMcap: bMq > 0 ? bMc / bMq : null });
  if (sq > 0) Object.assign(out, { sellUsd: sUsd / sq, sellMcap: sMq > 0 ? sMc / sMq : null });
  return out;
}

/** One round trip in a coin: from the first buy while flat until the position is fully sold again. */
export type Round = TokenMeta & {
  openedAt: number;
  /** time of the last trade in the round (the closing sell, once closed) */
  lastAt: number;
  open: boolean;
  /** native put in (buys, fees included) and taken out (sells, after fees) */
  spent: number;
  received: number;
  /** closed: received − spent; open: realised so far on partial sells */
  pnl: number;
  /** token-weighted average market cap of the buys / sells */
  entryMcap: number | null;
  exitMcap: number | null;
  buys: number;
  sells: number;
};

/**
 * Groups filled trades into round trips per coin, newest activity first. Failed transactions don't move a
 * position, so they don't start, extend or close a round.
 */
export function rounds(trades: Trade[]): Round[] {
  const open = new Map<string, Round & { qty: number; bq: number; bMc: number; sq: number; sMc: number }>();
  const done: Round[] = [];
  for (const t of [...trades].sort((a, b) => a.ts - b.ts)) {
    if (t.status !== 'filled') continue;
    const key = posKey(t.chain, t.address);
    let r = open.get(key);
    if (!r) {
      if (t.side !== 'buy') continue; // a sell without a buy in the history (trimmed): nothing to pair it with
      r = {
        chain: t.chain, address: t.address, symbol: t.symbol, name: t.name, image: t.image,
        openedAt: t.ts, lastAt: t.ts, open: true, spent: 0, received: 0, pnl: 0, entryMcap: null, exitMcap: null,
        buys: 0, sells: 0, qty: 0, bq: 0, bMc: 0, sq: 0, sMc: 0,
      };
      open.set(key, r);
    }
    r.lastAt = t.ts;
    r.image ||= t.image;
    if (t.side === 'buy') {
      r.qty += t.qtyDelta;
      r.spent += -t.cashDelta;
      r.buys++;
      const mc = filledMcap(t);
      if (mc) { r.bMc += mc * t.qtyDelta; r.bq += t.qtyDelta; }
    } else {
      const sold = -t.qtyDelta;
      const before = r.qty;
      r.qty -= sold;
      r.received += t.cashDelta;
      r.pnl += t.pnl ?? 0;
      r.sells++;
      const mc = filledMcap(t);
      if (mc) { r.sMc += mc * sold; r.sq += sold; }
      // same closing rule as applyTrade
      if (sold / before >= 0.999999 || r.qty <= before * 1e-9) {
        open.delete(key);
        r.open = false;
        r.pnl = r.received - r.spent;
        done.push(finish(r));
      }
    }
  }
  return [...done, ...[...open.values()].map(finish)].sort((a, b) => b.lastAt - a.lastAt);

  function finish(r: Round & { bq: number; bMc: number; sq: number; sMc: number }): Round {
    const { qty: _q, bq, bMc, sq, sMc, ...out } = r as Round & { qty: number; bq: number; bMc: number; sq: number; sMc: number };
    return { ...out, entryMcap: bq > 0 ? bMc / bq : null, exitMcap: sq > 0 ? sMc / sq : null };
  }
}

/**
 * The market cap an order is checked against. A drained (rugged) pool has no market cap: its sell orders see 0, so a
 * stop-loss still closes the position (for what is left, ~nothing); its buy orders see none, so they never buy into it.
 */
export const triggerMcap = (side: Side, m: { drained?: boolean; context: { mcap_usd: number | null } }) =>
  m.drained ? (side === 'sell' ? 0 : null) : m.context.mcap_usd;

/**
 * Why a trigger can't be placed, or null: a limit buy and a stop loss sit below the market cap now, a take profit above
 * it. A trigger on the wrong side fires at once (seen: a stop loss left at the take profit's 2x target sold the whole
 * position the moment it was placed).
 */
export function triggerProblem(kind: 'limit' | 'tp' | 'sl', target: number, current: number): string | null {
  if (!(target > 0)) return 'Enter a target market cap';
  if (!(current > 0)) return null; // no price to compare with (a drained coin): the order waits for one
  const now = `the market cap now ($${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(current)})`;
  if (kind === 'tp') return target > current ? null : `A take profit must be above ${now}`;
  if (target < current) return null;
  return kind === 'sl' ? `A stop loss must be below ${now}` : `A limit buy must be below ${now}. Use Market to buy now`;
}

/** Should this open order fire at the given market cap? */
export const orderHit = (o: Order, mcapUsd: number | null) =>
  o.status === 'open' && mcapUsd != null && (o.dir === 'below' ? mcapUsd <= o.targetMcap : mcapUsd >= o.targetMcap);

export type Summary = {
  valueUsd: number; startUsd: number; pnlUsd: number; openUsd: number; realisedUsd: number;
  /** wins / (wins + losses); closed rounds within ±BREAKEVEN count as breakeven and as neither */
  winRate: number | null; closed: number; wins: number; losses: number; breakeven: number;
};

/** A closed round within ±5% of what was put in is breakeven, not a win or a loss. */
export const BREAKEVEN = 0.05;

/** Portfolio totals in USD at the given native prices. Open positions are valued at what selling them would return. */
/** A position's live pool, when one is streaming (falls back to the position's last stored mark). */
export type LivePool = (p: Position) => { pool: { solReserve: number; tokenReserve: number }; nativeUsd: number } | undefined;

/** Portfolio totals for one chain, or every chain when `only` is left out. */
export function summary(s: WalletState, nativeUsd: Partial<Record<Chain, number>>, live?: LivePool, only?: Chain): Summary {
  let valueUsd = 0, startUsd = 0, openUsd = 0, realisedUsd = 0, wins = 0, losses = 0, breakeven = 0;
  for (const c of CHAIN_IDS) {
    if (only && c !== only) continue;
    const n = nativeUsd[c] ?? 0;
    valueUsd += s.balances[c] * n;
    startUsd += s.start[c] * n;
  }
  for (const r of rounds(s.trades)) {
    if (r.open || (only && r.chain !== only) || !(r.spent > 0)) continue;
    const ret = r.pnl / r.spent;
    // ±5% inclusive; the epsilon keeps float noise (1.05 - 1 = 0.0500…04) on the breakeven side
    if (Math.abs(ret) <= BREAKEVEN + 1e-9) breakeven++;
    else if (ret > 0) wins++;
    else losses++;
  }
  for (const p of Object.values(s.positions)) {
    if (only && p.chain !== only) continue;
    const l = p.qty > 0 ? live?.(p) : undefined;
    const n = l?.nativeUsd ?? nativeUsd[p.chain] ?? p.lastNativeUsd ?? 0;
    realisedUsd += p.realised * n;
    if (p.qty > 0) {
      const pool = l?.pool ?? p.lastPool;
      const exit = pool ? exitValue({ ...pool, decimals: 0 }, p.chain, p.qty, s.settings.speed) : 0;
      valueUsd += exit * n;
      openUsd += (exit - p.cost) * n;
    }
  }
  const decided = wins + losses;
  return {
    valueUsd, startUsd, pnlUsd: valueUsd - startUsd, openUsd, realisedUsd,
    winRate: decided ? wins / decided : null, closed: decided + breakeven, wins, losses, breakeven,
  };
}

/**
 * "Sell initials": the % of the holding to sell to take back what is still in the coin (bought − already sold), so the
 * rest rides for free. Priced off the value of selling it all (more impact than a part), so it errs on getting a
 * little more back. Null when nothing is held, nothing is left to take back, or the holding is worth no more than that.
 */
export function initialsPct(p: { qty: number; bought: number; sold: number }, exitAll: number): number | null {
  const owed = p.bought - p.sold;
  if (!(p.qty > 0) || !(owed > 0) || !(exitAll > owed)) return null;
  return Math.ceil((owed / exitAll) * 1000) / 10; // one decimal, rounded up
}
