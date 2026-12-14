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
};

/** Which units a chart is plotting: whichever of market cap / price the visible range sits nearer to (log scale). */
export function chartUnits(visibleMid: number, priceUsd: number, mcapUsd: number): 'price' | 'mcap' {
  if (!(visibleMid > 0) || !(mcapUsd > 0)) return 'mcap';
  if (!(priceUsd > 0)) return 'mcap';
  return Math.abs(Math.log(visibleMid / mcapUsd)) <= Math.abs(Math.log(visibleMid / priceUsd)) ? 'mcap' : 'price';
}

/** Where a market-cap line sits on the chart: as is on a market-cap chart, divided by supply on a price chart. */
export const toChartValue = (mcap: number, units: 'price' | 'mcap', livePrice: number, liveMcap: number) =>
  units === 'price' && liveMcap > 0 ? mcap * (livePrice / liveMcap) : mcap;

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
 * trusted if the chart's symbol names the token or its pair, otherwise only within 3x of the API market cap.
 */
export function tickFromClose(
  close: number,
  symbol: string,
  api: { priceUsd: number; mcapUsd: number; address: string; pair: string },
): { mcapUsd: number; priceUsd: number } | null {
  if (!(close > 0) || !(api.priceUsd > 0) || !(api.mcapUsd > 0)) return null;
  const supply = api.mcapUsd / api.priceUsd;
  const units = chartUnits(close, api.priceUsd, api.mcapUsd);
  const mcapUsd = units === 'mcap' ? close : close * supply;
  const sym = symbol.toLowerCase();
  const named = [api.address, api.pair].some((a) => a && sym.includes(a.toLowerCase()));
  if (!named && (mcapUsd > api.mcapUsd * 3 || mcapUsd < api.mcapUsd / 3)) return null;
  return { mcapUsd, priceUsd: mcapUsd / supply };
}

/** content.ts → background: the user clicked or typed on a trading page, so the side panel may be opened. */
export const OPEN_PANEL = 'trench-open-panel';
