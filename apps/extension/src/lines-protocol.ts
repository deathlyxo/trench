// Message from content.ts (isolated world) to chart-lines.ts (page world). Memecoins are read by market cap, so the
// lines are market caps: the token-weighted average market cap at the paper fills.
export const LINES_MESSAGE = 'trench-chart-lines';

export type LinesMessage = {
  source: typeof LINES_MESSAGE;
  /** average market cap (USD) of the current position's buys / sells, or null for no line */
  buyMcap: number | null;
  sellMcap: number | null;
  /** live price and market cap, to tell whether the chart is plotting market cap or price */
  priceUsd: number;
  mcapUsd: number;
  /** USD price of the chain's coin: charts can be drawn in SOL / BNB / ETH instead of USD */
  nativeUsd: number;
  /** open orders on this coin: a line each at its market cap (USD), e.g. "Limit 0.5 SOL", "TP 50%" */
  orders: ChartOrder[];
};

export type ChartOrder = { id: string; side: 'buy' | 'sell'; mcap: number; label: string };

const ORDER_LABEL = { limit: 'Limit', tp: 'TP', sl: 'SL' } as const;

/** "Limit 0.5 SOL" for a buy (coin to spend), "Limit 50%" / "TP 100%" for a sell (share of the position). */
export function orderLabel(o: { kind: 'limit' | 'tp' | 'sl'; side: 'buy' | 'sell'; amount?: number; pct?: number }, coin: string): string {
  const size = o.side === 'buy' ? `${Number((o.amount ?? 0).toPrecision(4))} ${coin}` : `${Number((o.pct ?? 0).toPrecision(3))}%`;
  return `${ORDER_LABEL[o.kind]} ${size}`;
}

/**
 * How a chart draws market cap: chart value = market cap (USD) x the returned factor. Charts plot market cap or
 * price, in USD or in the chain's coin (GMGN's USD / SOL / BNB toggle); the factor is whichever of the four puts
 * the known market cap nearest the chart's value (log scale). 1 (USD market cap) when unknown.
 */
export function chartScale(chartValue: number, priceUsd: number, mcapUsd: number, nativeUsd: number): number {
  if (!(chartValue > 0) || !(mcapUsd > 0)) return 1;
  const perPrice = priceUsd > 0 ? priceUsd / mcapUsd : 0;
  const perNative = nativeUsd > 0 ? 1 / nativeUsd : 0;
  const off = (f: number) => Math.abs(Math.log(chartValue / (mcapUsd * f)));
  return [1, perPrice, perNative, perPrice * perNative].filter((f) => f > 0).reduce((best, f) => (off(f) < off(best) ? f : best), 1);
}

// ── live ticks: the site's chart is the fastest price source we have ─────────

/** Page world → content script: the latest candle close on the site's chart, in the chart's own units. */
export const CHART_TICK_MESSAGE = 'trench-chart-tick';
export type ChartTickMessage = { source: typeof CHART_TICK_MESSAGE; close: number; symbol: string; ts: number };

/** Content script → extension (panel, background): a live market cap for one token. */
export const LIVE_TICK = 'trench-live-tick';
export type LiveTick = { type: typeof LIVE_TICK; chain: string; address: string; mcapUsd: number; priceUsd: number; ts: number };

/**
 * Turns a chart close into a live market cap and price, using the slower API market for the token's supply.
 * Returns null when the close can't be this token (a chart left over from another page, or a different pair):
 * Within 3x of the API market cap, or 10x if the chart's symbol names the token or its pair (a real fast pump).
 */
export function tickFromClose(
  close: number,
  symbol: string,
  api: { priceUsd: number; mcapUsd: number; nativeUsd: number; address: string; pair: string },
): { mcapUsd: number; priceUsd: number } | null {
  if (!(close > 0) || !(api.priceUsd > 0) || !(api.mcapUsd > 0)) return null;
  const supply = api.mcapUsd / api.priceUsd;
  const mcapUsd = close / chartScale(close, api.priceUsd, api.mcapUsd, api.nativeUsd);
  const sym = symbol.toLowerCase();
  const named = [api.address, api.pair].some((a) => a && sym.includes(a.toLowerCase()));
  // always bounded: an unconverted SOL/BNB chart once recorded a 0K coin's entry as ~00
  const limit = named ? 10 : 3;
  if (mcapUsd > api.mcapUsd * limit || mcapUsd < api.mcapUsd / limit) return null;
  return { mcapUsd, priceUsd: mcapUsd / supply };
}

/** content.ts → background: the user clicked or typed on a trading page, so the side panel may be opened. */
export const OPEN_PANEL = 'trench-open-panel';

/** link.ts (on the HQ site's /connect page) → background: a one-time sign-in pass for the extension. */
export const LINK_SESSION = 'trench-link-session';
