import type { Metadata } from 'next';
import Leaderboard from './Leaderboard';

export const metadata: Metadata = { title: 'Leaderboard' };

export default function Page() {
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Leaderboard</h1>
        <p>
          Practice accounts ranked by return on the paper SOL they put in. Open positions count as nothing until
          they're sold, so only banked gains score. Seasons with a fresh start for everyone are coming.
        </p>
      </div>
      <Leaderboard />
    </div>
  );
}
