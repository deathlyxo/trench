import type { Metadata } from 'next';
import { Suspense } from 'react';
import Profile from './Profile';

export const metadata: Metadata = { title: 'Trader profile' };

// shortcut: profiles live at /u/?h=<handle> because a static export has no server to route /u/<handle>;
// add a Cloudflare Pages rewrite (/u/:h → /u/?h=:h) for pretty links when we deploy.
export default function Page() {
  return (
    <div className="wrap">
      <Suspense fallback={<p className="notice">Loading…</p>}>
        <Profile />
      </Suspense>
    </div>
  );
}
