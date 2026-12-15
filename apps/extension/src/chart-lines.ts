// Page-world script on Axiom, GMGN and Padre. These terminals chart with the TradingView charting library, which runs
// in a same-origin iframe exposing `tradingViewApi`. We draw locked, unsaved horizontal lines on it: green at the
// average market cap of the paper buys, red at that of the paper sells. The lines never enter the site's saved layout or undo history.
import { CHART_TICK_MESSAGE, LINES_MESSAGE, chartScale, type ChartTickMessage, type LinesMessage } from './lines-protocol.ts';

type Shape = { id: string; key: string };
type ChartApi = {
  symbol(): string;
  exportData(o: Record<string, unknown>): Promise<{ schema: { type?: string; plotTitle?: string; sourceType?: string }[]; data: ArrayLike<number>[] }>;
  createShape(point: { time: number; price: number }, options: Record<string, unknown>): Promise<string> | string;
  removeEntity(id: string): void;
  getShapeById(id: string): unknown;
  getPanes(): { getMainSourcePriceScale(): { getVisiblePriceRange(): { from: number; to: number } | null } }[];
};
type TvApi = { chartsCount(): number; chart(i: number): ChartApi };

const GREEN = '#22d58b';
const RED = '#ff5468';
let last: LinesMessage | null = null;
/** our shapes per chart object */
const drawn = new WeakMap<ChartApi, { buy?: Shape; sell?: Shape }>();

function tvApis(): TvApi[] {
  const out: TvApi[] = [];
  for (const f of document.querySelectorAll<HTMLIFrameElement>('iframe')) {
    try {
      const api = (f.contentWindow as unknown as { tradingViewApi?: TvApi } | null)?.tradingViewApi;
      if (api && typeof api.chartsCount === 'function') out.push(api);
    } catch {
      /* cross-origin frame: not a chart we can reach */
    }
  }
  return out;
}

const fmt = (n: number) => (n >= 1000 ? `$${Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(n)}` : `$${Number(n.toPrecision(4))}`);

function remove(chart: ChartApi, s?: Shape) {
  if (!s) return;
  try { chart.removeEntity(s.id); } catch { /* already gone */ }
}

async function place(chart: ChartApi, value: number, label: string, color: string, below: boolean): Promise<Shape | undefined> {
  const key = `${chart.symbol()}|${value}`;
  const id = await chart.createShape(
    { time: Math.floor(Date.now() / 1000), price: value },
    {
      shape: 'horizontal_line',
      lock: true,
      disableSelection: true,
      disableSave: true,
      disableUndo: true,
      text: label,
      // showPrice off: the axis tag would show the chart's own units (a price on a price chart) next to our MC label
      overrides: { linecolor: color, linewidth: 1, linestyle: 2, showLabel: true, showPrice: false, textcolor: color, horzLabelsAlign: 'left', vertLabelsAlign: below ? 'top' : 'bottom', fontsize: 11, bold: true },
    },
  );
  return id ? { id: String(id), key } : undefined;
}

let busy = false;
async function apply() {
  if (busy || !last) return;
  busy = true;
  try {
    for (const api of tvApis()) {
      for (let i = 0; i < api.chartsCount(); i++) {
        const chart = api.chart(i);
        const mine = drawn.get(chart) ?? {};
        const range = chart.getPanes()[0]?.getMainSourcePriceScale().getVisiblePriceRange();
        // USD or SOL/BNB/ETH, market cap or price: whatever the chart is drawing (unknown range: USD price, as before)
        const scale = range
          ? chartScale((range.from + range.to) / 2, last.priceUsd, last.mcapUsd, last.nativeUsd)
          : last.mcapUsd > 0 ? last.priceUsd / last.mcapUsd : 1;
        const want = {
          buy: last.buyMcap ? last.buyMcap * scale : null,
          sell: last.sellMcap ? last.sellMcap * scale : null,
        };
        for (const side of ['buy', 'sell'] as const) {
          const value = want[side];
          const mc = side === 'buy' ? last.buyMcap : last.sellMcap;
          const have = mine[side];
          const key = value != null ? `${chart.symbol()}|${value}` : '';
          // keep a line that is still on the chart at the right value; otherwise replace it
          if (have && have.key === key && chart.getShapeById(have.id)) continue;
          remove(chart, have);
          delete mine[side];
          if (value != null && value > 0) {
            // always labelled in market cap, even if the chart is switched to price
            const label = `Paper avg ${side} MC ${fmt(mc!)}`;
            // buy label above its line, sell label below: they never overlap, even when both lines sit at the same MC
            mine[side] = await place(chart, value, label, side === 'buy' ? GREEN : RED, side === 'sell');
          }
        }
        drawn.set(chart, mine);
      }
    }
  } catch (e) {
    console.debug('[trench] chart lines:', e);
  } finally {
    busy = false;
  }
}

window.addEventListener('message', (ev) => {
  // only our own content script, from this page
  if (ev.source !== window || (ev.data as LinesMessage | null)?.source !== LINES_MESSAGE) return;
  const d = ev.data as LinesMessage;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  last = { source: LINES_MESSAGE, buyMcap: num(d.buyMcap), sellMcap: num(d.sellMcap), priceUsd: num(d.priceUsd) ?? 0, mcapUsd: num(d.mcapUsd) ?? 0, nativeUsd: num(d.nativeUsd) ?? 0 };
  void apply();
});

// charts load late and are rebuilt when the user switches price/mcap, interval or token: keep the lines in place
setInterval(() => void apply(), 1000);

// Live feed: the site streams its chart over its own websocket, so the newest candle close is the freshest price we
// can get. Read it about once a second and hand it to the content script (only the number leaves this script).
let lastClose = 0;
let lastSent = 0;
let reading = false;
async function readTick() {
  if (reading || document.hidden) return;
  reading = true;
  try {
    const chart = tvApis()[0]?.chart(0);
    if (!chart) return;
    const now = Math.floor(Date.now() / 1000);
    const out = await chart.exportData({ includeTime: true, includeSeries: true, from: now - 600 });
    const row = out.data[out.data.length - 1];
    // find the main series' close by name: extra series (volume, overlays) can shift the columns
    const col = out.schema.findIndex((s) => s.type === 'value' && s.plotTitle === 'close');
    const close = row ? Number(row[col >= 0 ? col : 4]) : NaN;
    if (!(close > 0)) return;
    // send on change, and at least every 5 s so the panel knows the feed is alive
    if (close === lastClose && Date.now() - lastSent < 5000) return;
    lastClose = close;
    lastSent = Date.now();
    const msg: ChartTickMessage = { source: CHART_TICK_MESSAGE, close, symbol: String(chart.symbol()).slice(0, 200), ts: Date.now() };
    window.postMessage(msg, location.origin);
  } catch {
    /* chart not ready, or no data yet */
  } finally {
    reading = false;
  }
}
setInterval(() => void readTick(), 500);
