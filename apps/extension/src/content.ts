// Content script (isolated world) on Axiom, GMGN and Padre. Works out which token the page shows, reads the paper
// wallet, and hands the average buy / sell prices to chart-lines.ts (page world), which draws them on the site's
// TradingView chart, as market caps. No page data is read and nothing is sent anywhere but that same-page message.
import { parsePageUrl } from '@trench/shared';
import { avgPrices, migrate, type WalletState } from './ledger.ts';
import { fetchMarket, resolvePage, type Market } from './market.ts';
import { CHAINS } from './chains.ts';
import { CHART_TICK_MESSAGE, LINES_MESSAGE, LIVE_TICK, OPEN_PANEL, orderLabel, tickFromClose, type ChartTickMessage, type LinesMessage, type LiveTick } from './lines-protocol.ts';

const KEY = 'trench.paper';
let url = '';
let target: { chain: Market['chain']; address: string } | null = null;
let market: Market | null = null;
let wallet: WalletState | null = null;
let marketAt = 0;

async function loadWallet() {
  wallet = migrate(((await chrome.storage.local.get(KEY)) as Record<string, unknown>)[KEY]);
}

function post() {
  let msg: LinesMessage = { source: LINES_MESSAGE, buyMcap: null, sellMcap: null, priceUsd: 0, mcapUsd: 0, nativeUsd: 0, orders: [] };
  if (wallet?.settings.chartLines !== false && target && market) {
    const t = target;
    const a = avgPrices(wallet!, t.chain, t.address);
    // open limit / take-profit / stop-loss orders on this coin: a line each at its market cap
    const orders = wallet!.orders
      .filter((o) => o.status === 'open' && o.chain === t.chain && o.address === t.address && o.targetMcap > 0)
      .map((o) => ({ id: o.id, side: o.side, mcap: o.targetMcap, label: orderLabel(o, CHAINS[t.chain].native) }));
    msg = { ...msg, buyMcap: a.buyMcap, sellMcap: a.sellMcap, priceUsd: market.priceUsd, mcapUsd: market.context.mcap_usd ?? 0, nativeUsd: market.nativeUsd, orders };
  }
  window.postMessage(msg, location.origin);
}

/** SPA navigation: the URL changes without a reload, so watch it. */
async function sync() {
  if (location.href !== url) {
    url = location.href;
    target = null;
    market = null;
    post(); // clear lines from the previous token right away
    const page = parsePageUrl(url);
    target = page ? await resolvePage(page).catch(() => null) : null;
    marketAt = 0;
  }
  // current price and market cap tell the page script whether the chart is in price or market-cap units
  if (target && Date.now() - marketAt > 15_000) {
    marketAt = Date.now();
    market = (await fetchMarket(target.chain, target.address).catch(() => null)) ?? market;
  }
  post();
}

// Live chart ticks from the page script → a live market cap for the extension (panel P&L, fills, orders).
window.addEventListener('message', (ev) => {
  if (ev.source !== window || (ev.data as ChartTickMessage | null)?.source !== CHART_TICK_MESSAGE) return;
  const d = ev.data as ChartTickMessage;
  if (!target || !market || typeof d.close !== 'number' || typeof d.symbol !== 'string') return;
  const t = tickFromClose(d.close, d.symbol, {
    priceUsd: market.priceUsd,
    mcapUsd: market.context.mcap_usd ?? 0,
    nativeUsd: market.nativeUsd,
    address: target.address,
    pair: market.context.pair,
  });
  if (!t) return;
  const tick: LiveTick = { type: LIVE_TICK, chain: target.chain, address: target.address, ...t, ts: Date.now() };
  // the panel may be closed and the worker asleep: a failed send just means nobody is listening
  chrome.runtime.sendMessage(tick).catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY]) {
    wallet = migrate(changes[KEY].newValue);
    post();
  }
});

// Chrome opens a side panel only right after a user gesture: the first click or key press on the page opens it.
// Once per page load, so closing the panel isn't undone by the next click.
const openPanel = () => chrome.runtime.sendMessage({ type: OPEN_PANEL }).catch(() => {});
window.addEventListener('pointerdown', openPanel, { once: true, capture: true });
window.addEventListener('keydown', openPanel, { once: true, capture: true });

void loadWallet().then(sync);
setInterval(() => void sync(), 1000);
