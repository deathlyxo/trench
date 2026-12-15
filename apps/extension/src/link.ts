// Runs on the HQ site only. Its /connect page (apps/web/app/(hq)/connect/Connect.tsx) hands over a one-time sign-in
// pass; this relays it to the background, which redeems it for the extension's own session.
import { LINK_SESSION } from './lines-protocol.ts';

const reply = (data: Record<string, unknown>) => window.postMessage(data, location.origin);

window.addEventListener('message', (ev) => {
  // only the site's own page, in this tab
  if (ev.source !== window || ev.origin !== location.origin) return;
  const d = ev.data as { source?: string; tokenHash?: unknown } | null;
  if (d?.source === 'trench-hq-ping') return reply({ source: 'trench-ext-ready' });
  if (d?.source !== 'trench-hq-link' || typeof d.tokenHash !== 'string' || d.tokenHash.length > 200) return;
  chrome.runtime.sendMessage({ type: LINK_SESSION, tokenHash: d.tokenHash }, (res: { ok: boolean; error?: string } | undefined) => {
    reply({ source: 'trench-ext-linked', ok: Boolean(res?.ok), error: res?.error ?? chrome.runtime.lastError?.message });
  });
});
