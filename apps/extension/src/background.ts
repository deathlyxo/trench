// Opens the side panel from the toolbar icon, and fills limit / take-profit / stop-loss orders while the
// panel is closed (Chrome's minimum alarm period is 30 s; the open panel checks every few seconds).
import type { Chain } from '@trench/shared';
import * as api from './api.ts';
import { LINK_SESSION, LIVE_TICK, OPEN_PANEL, type LiveTick } from './lines-protocol.ts';
import { applyTick } from './market.ts';
import { checkOrders, markPositions } from './wallet.ts';

const ALARM = 'trench-orders';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

// The panel exists only in tabs on a trading site: off by default, switched on per tab. Leaving the site hides it,
// coming back shows it again. Tab URLs are readable here only for host-permitted sites, which is all we need.
const TRADING = /^https:\/\/(axiom\.trade|gmgn\.ai|trade\.padre\.gg)(\/|$)/;

const syncTab = (tabId: number, url?: string) =>
  chrome.sidePanel.setOptions({ tabId, path: 'panel.html', enabled: TRADING.test(url ?? '') }).catch(() => {});

void chrome.sidePanel.setOptions({ enabled: false }).catch(console.error);
void chrome.tabs.query({}).then((tabs) => tabs.forEach((t) => t.id != null && syncTab(t.id, t.url)));
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url || info.status === 'loading') void syncTab(tabId, tab.url);
});

// Chrome opens a side panel only right after a click or key press: content.ts reports the first one on a trading
// page, once per tab, and the panel opens. open() must run before any await to keep that user gesture.
chrome.runtime.onMessage.addListener((msg: { type?: string }, sender) => {
  const tabId = sender.tab?.id;
  if (msg?.type !== OPEN_PANEL || tabId == null || !TRADING.test(sender.tab?.url ?? '')) return;
  chrome.sidePanel.open({ tabId }).catch(() => {});
});

// The HQ site's /connect page (via link.ts) hands over a one-time sign-in pass for the account signed in there.
// Accepted only from the site's own pages; redeeming it gives the extension its own session.
chrome.runtime.onMessage.addListener((msg: { type?: string; tokenHash?: unknown }, sender, sendResponse) => {
  if (msg?.type !== LINK_SESSION) return;
  if (!api.configured || !sender.tab || !sender.url || new URL(sender.url).origin !== new URL(api.SITE_URL).origin || typeof msg.tokenHash !== 'string') {
    sendResponse({ ok: false, error: 'not_allowed' });
    return;
  }
  api.redeemLink(msg.tokenHash).then(
    () => sendResponse({ ok: true }),
    (e: Error) => sendResponse({ ok: false, error: e.message }),
  );
  return true; // answers asynchronously
});

// Service workers restart often; make sure the alarm exists every time this one wakes.
void chrome.alarms.get(ALARM).then(async (a) => {
  if (!a) await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
});

// Live market caps from the site's chart (content.ts): orders on the open token fill on the live price.
// Only our own content scripts can message the worker (no externally_connectable), but check the shape anyway.
chrome.runtime.onMessage.addListener((msg: LiveTick, sender) => {
  if (msg?.type !== LIVE_TICK || !sender.tab || !(msg.mcapUsd > 0) || !(msg.priceUsd > 0)) return;
  applyTick(msg.chain as Chain, msg.address, { mcapUsd: msg.mcapUsd, priceUsd: msg.priceUsd, ts: Math.min(msg.ts, Date.now()), source: 'chart' });
  // at most every 3 s: ticks arrive ~1/s and each check reads the other open orders' markets from the API
  if (Date.now() - lastCheck > 3000) {
    lastCheck = Date.now();
    void checkOrders().catch(console.error);
  }
});
let lastCheck = 0;

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) void checkOrders().then(markPositions).catch(console.error);
});
