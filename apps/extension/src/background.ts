// Opens the side panel from the toolbar icon, and fills limit / take-profit / stop-loss orders while the
// panel is closed (Chrome's minimum alarm period is 30 s; the open panel checks every few seconds).
import { checkOrders, markPositions } from './wallet.ts';

const ALARM = 'trench-orders';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

// Service workers restart often; make sure the alarm exists every time this one wakes.
void chrome.alarms.get(ALARM).then(async (a) => {
  if (!a) await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) void checkOrders().then(markPositions).catch(console.error);
});
