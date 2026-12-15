import type { Metadata } from 'next';
import { Suspense } from 'react';
import Portfolio from './Portfolio';

export const metadata: Metadata = { title: 'Portfolio' };

export default function Page() {
  return (
    <>
      <div className="page-head">
        <h1>Portfolio</h1>
        <p>Your practice account on each chain: paper balance, open positions and every round trip you've traded.</p>
      </div>
      <Suspense fallback={<p className="notice">Loading…</p>}>
        <Portfolio />
      </Suspense>
    </>
  );
}
