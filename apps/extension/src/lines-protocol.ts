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
