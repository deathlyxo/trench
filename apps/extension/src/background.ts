// Opens the side panel from the toolbar icon, and fills limit / take-profit / stop-loss orders while the
// panel is closed (Chrome's minimum alarm period is 30 s; the open panel checks every few seconds).
import type { Chain } from '@trench/shared';
import { LIVE_TICK, type LiveTick } from './lines-protocol.ts';
import { applyTick } from './market.ts';
import { checkOrders, markPositions } from './wallet.ts';

const ALARM = 'trench-orders';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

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
