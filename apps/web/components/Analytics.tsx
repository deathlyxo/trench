'use client';

import { useEffect } from 'react';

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
        mask_all_text: false,
        mask_all_element_attributes: false,
      }),
    );
  }, []);
  return null;
}
