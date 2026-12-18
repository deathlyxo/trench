'use client';

import { useEffect } from 'react';

// sign-in links carry tokens in the hash and query; never send those to PostHog
const SECRET = /^(access_token|refresh_token|provider_token|token|token_hash|code|type)$/;
const URLISH = /url|referrer|pathname|href/i;
export function scrub(u: string) {
  try {
    const url = new URL(u, 'http://x');
    url.hash = '';
    for (const k of [...url.searchParams.keys()]) if (SECRET.test(k)) url.searchParams.delete(k);
    return u.startsWith('/') ? url.pathname + url.search : url.toString();
  } catch {
    return u.split(/[?#]/)[0]!;
  }
}

/** PostHog page views, clicks and uncaught errors. Does nothing until a project key is set in .env.local. */
export default function Analytics() {
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key || navigator.doNotTrack === '1') return;
    void import('posthog-js').then(({ default: posthog }) =>
      posthog.init(key, {
        api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
        capture_pageview: 'history_change', // static export: client-side page changes count as views
        capture_exceptions: true,
        person_profiles: 'identified_only',
        disable_session_recording: true, // shortcut: no replays (privacy, free-tier volume); turn on in PostHog if bugs need them
        before_send: (e) => {
          if (!e) return e;
          // every URL-ish field, including $initial_* and $session_entry_* in $set / $set_once
          for (const bag of [e.properties, e.$set, e.$set_once] as (Record<string, unknown> | undefined)[])
            for (const k in bag ?? {}) if (URLISH.test(k) && typeof bag![k] === 'string') bag![k] = scrub(bag![k] as string);
          return e;
        },
      }),
    );
  }, []);
  return null;
}
