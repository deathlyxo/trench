// Page-world script on Axiom, GMGN and Padre. These terminals chart with the TradingView charting library, which runs
// in a same-origin iframe exposing `tradingViewApi`. We draw locked, unsaved horizontal lines on it: green at the
// average market cap of the paper buys, red at that of the paper sells, and a dotted line per open limit / TP / SL order.
// Labels sit on the right by the MC scale. The lines never enter the site's saved layout or undo history.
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
/** our shapes per chart object, by line: 'avg-buy', 'avg-sell', 'order-<id>' */
const drawn = new WeakMap<ChartApi, Record<string, Shape>>();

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

/** One line we want on the chart: its market cap (USD) and how it looks. */
type Want = { key: string; mcap: number; label: string; color: string; below: boolean; style: number };

async function place(chart: ChartApi, value: number, w: Want): Promise<Shape | undefined> {
  const key = `${chart.symbol()}|${value}|${w.label}`;
  const id = await chart.createShape(
    { time: Math.floor(Date.now() / 1000), price: value },
    {
      shape: 'horizontal_line',
      lock: true,
      disableSelection: true,
      disableSave: true,
      disableUndo: true,
      text: w.label,
      // labels on the right, by the MC scale. showPrice off: the axis tag would show the chart's own units (a price on
      // a price chart) next to our market-cap label
      overrides: { linecolor: w.color, linewidth: 1, linestyle: w.style, showLabel: true, showPrice: false, textcolor: w.color, horzLabelsAlign: 'right', vertLabelsAlign: w.below ? 'top' : 'bottom', fontsize: 11, bold: true },
    },
  );
  return id ? { id: String(id), key } : undefined;
}

/** Average buy / sell lines (dashed) and a line per open order (dotted): green for buys, red for sells. */
function wanted(m: LinesMessage): Want[] {
  const out: Want[] = [];
  // buy labels above their line, sell labels below: they never overlap, even at the same market cap
  if (m.buyMcap) out.push({ key: 'avg-buy', mcap: m.buyMcap, label: `Paper avg buy MC ${fmt(m.buyMcap)}`, color: GREEN, below: false, style: 2 });
  if (m.sellMcap) out.push({ key: 'avg-sell', mcap: m.sellMcap, label: `Paper avg sell MC ${fmt(m.sellMcap)}`, color: RED, below: true, style: 2 });
  for (const o of m.orders) {
    out.push({ key: `order-${o.id}`, mcap: o.mcap, label: o.label, color: o.side === 'buy' ? GREEN : RED, below: o.side === 'sell', style: 1 });
  }
  return out;
}

let busy = false;
async function apply() {
  if (busy || !last) return;
  busy = true;
  try {
    const want = wanted(last);
    for (const api of tvApis()) {
      for (let i = 0; i < api.chartsCount(); i++) {
        const chart = api.chart(i);
        const mine = drawn.get(chart) ?? {};
        const range = chart.getPanes()[0]?.getMainSourcePriceScale().getVisiblePriceRange();
        // USD or SOL/BNB/ETH, market cap or price: whatever the chart is drawing (unknown range: USD price, as before)
        const scale = range
          ? chartScale((range.from + range.to) / 2, last.priceUsd, last.mcapUsd, last.nativeUsd)
          : last.mcapUsd > 0 ? last.priceUsd / last.mcapUsd : 1;
        for (const w of want) {
          const value = w.mcap * scale;
          const have = mine[w.key];
          // keep a line that is still on the chart at the right value with the right text; otherwise replace it
          if (have && have.key === `${chart.symbol()}|${value}|${w.label}` && chart.getShapeById(have.id)) continue;
          remove(chart, have);
          delete mine[w.key];
          if (value > 0) {
            const s = await place(chart, value, w);
            if (s) mine[w.key] = s;
          }
        }
        // lines no longer wanted: a filled or cancelled order, a closed position
        for (const key of Object.keys(mine)) {
          if (!want.some((w) => w.key === key)) {
            remove(chart, mine[key]);
            delete mine[key];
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
  // from our content script, but checked anyway: plain numbers, short plain-text labels, at most 20 orders
  const orders = (Array.isArray(d.orders) ? d.orders : []).slice(0, 20).flatMap((o) =>
    o && typeof o.id === 'string' && (o.side === 'buy' || o.side === 'sell') && (num(o.mcap) ?? 0) > 0 && typeof o.label === 'string'
      ? [{ id: o.id.slice(0, 80), side: o.side, mcap: num(o.mcap)!, label: o.label.slice(0, 40) }]
      : [],
  );
  last = { source: LINES_MESSAGE, buyMcap: num(d.buyMcap), sellMcap: num(d.sellMcap), priceUsd: num(d.priceUsd) ?? 0, mcapUsd: num(d.mcapUsd) ?? 0, nativeUsd: num(d.nativeUsd) ?? 0, orders };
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
