import type { Metadata } from 'next';
import { Suspense } from 'react';
import Leaderboard from './Leaderboard';

export const metadata: Metadata = { title: 'Leaderboard' };

export default function Page() {
  return (
    <>
      <div className="page-head">
        <h1>Leaderboard</h1>
        <p>
          Practice accounts ranked by return on the paper money they put in, one board per chain. Open positions count as nothing until
          they're sold, so only banked gains score. Seasons with a fresh start for everyone are coming.
        </p>
      </div>
      <Suspense fallback={<p className="notice">Loading…</p>}>
        <Leaderboard />
      </Suspense>
    </>
  );
}
