'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import NotConnected from '../../../components/NotConnected';
import { supabase } from '../../../lib/supabase';

// window.postMessage protocol with the extension's content script on this page (apps/extension/src/link.ts).
const PING = 'trench-hq-ping';
const READY = 'trench-ext-ready';
const LINK = 'trench-hq-link';
const LINKED = 'trench-ext-linked';

type State = 'loading' | 'signed-out' | 'no-extension' | 'linking' | 'done' | { error: string };

/** Signs the Trench extension in as the account signed in here: one click, no second email code. */
export default function Connect() {
  const [state, setState] = useState<State>('loading');

  useEffect(() => {
    if (!supabase) return;
    let ready = false;
    let alive = true;
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== window || ev.origin !== location.origin) return;
      if (ev.data?.source === READY) ready = true;
      if (ev.data?.source === LINKED) setState(ev.data.ok ? 'done' : { error: String(ev.data.error ?? 'The extension refused the pass.') });
    };
    window.addEventListener('message', onMessage);
    void (async () => {
      const { data } = await supabase!.auth.getSession();
      if (!alive) return;
      if (!data.session) return setState('signed-out');
      // the content script answers pings once it has loaded; give it two seconds
      for (let i = 0; i < 20 && !ready; i++) {
        window.postMessage({ source: PING }, location.origin);
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!alive) return;
      if (!ready) return setState('no-extension');
      setState('linking');
      const { data: res, error } = await supabase!.functions.invoke('link-extension');
      if (error || !res?.token_hash) return setState({ error: "Couldn't create a sign-in pass for the extension." });
      window.postMessage({ source: LINK, tokenHash: res.token_hash }, location.origin);
    })();
    return () => {
      alive = false;
      window.removeEventListener('message', onMessage);
    };
  }, []);

  if (!supabase) return <NotConnected />;
  if (state === 'loading' || state === 'linking') return <p className="notice">Connecting the Trench extension…</p>;
  if (state === 'done')
    return (
      <div className="empty">
        <strong>Extension connected</strong>
        Your paper trades now go to your profile. You can close this tab.
      </div>
    );
  if (state === 'signed-out')
    return (
      <div className="empty">
        <strong>Sign in first</strong>
        Sign in on the Account page, then click Connect in the extension again.
        <div>
          <Link href="/account/" className="btn btn-primary">Go to Account</Link>
        </div>
      </div>
    );
  if (state === 'no-extension')
    return (
      <div className="empty">
        <strong>Trench extension not found</strong>
        Install or reload the Trench extension, then reload this page.
      </div>
    );
  return <p className="notice">Couldn't connect the extension: {state.error}</p>;
}
