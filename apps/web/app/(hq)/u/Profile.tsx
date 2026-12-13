'use client';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import NotConnected from '../../../components/NotConnected';
import { date, pct, qty, signedSol, tone, usd } from '../../../lib/format';
import { supabase } from '../../../lib/supabase';

type Trade = {
  side: 'buy' | 'sell'; symbol: string | null; address: string; decimals: number | null;
  qty_atoms: string; cash_lamports: string; mcap_usd: number | null; created_at: string;
};
type ProfileData = {
  handle: string; avatar_url: string | null; bio: string | null; is_public: boolean; joined_at: string;
  stats: { rank: number; return_pct: number; pnl_lamports: number; trades: number; wins: number; closed: number } | null;
  trades: Trade[];
};

export default function Profile() {
  const handle = useSearchParams().get('h') ?? '';
  const [p, setP] = useState<ProfileData | null | undefined>(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supabase || !handle) return;
    supabase.rpc('public_profile', { p_handle: handle }).then(({ data, error }) => {
      if (error) setError(error.message);
      else setP(data as ProfileData | null);
    });
  }, [handle]);

  if (!supabase) return <NotConnected />;
  if (!handle) return <p className="notice">No trader picked. Find one on the leaderboard.</p>;
  if (error) return <p className="notice">Couldn't load this profile: {error}</p>;
  if (p === undefined) return <p className="notice">Loading…</p>;
  if (p === null)
    return (
      <div className="empty">
        <strong>No public trader called “{handle}”</strong>
        The handle may be misspelled, or the profile is private.
      </div>
    );

  const s = p.stats;
  return (
    <>
      <div className="profile-head">
        {p.avatar_url?.startsWith('https://') ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="avatar" src={p.avatar_url} alt="" referrerPolicy="no-referrer" />
        ) : (
          <div className="avatar" aria-hidden>{p.handle[0]!.toUpperCase()}</div>
        )}
        <div>
          <h1>{p.handle}</h1>
          <p className="muted">
            Trading since {new Date(p.joined_at).toLocaleDateString('en', { month: 'long', year: 'numeric' })}
            {!p.is_public && ' (private profile: only you can see this)'}
          </p>
        </div>
      </div>
      {p.bio && <p style={{ marginTop: 18, maxWidth: '60ch' }}>{p.bio}</p>}

      <dl className="stats paper">
        <div className="stat"><dt>Rank</dt><dd className="num">{s ? `#${s.rank}` : '–'}</dd></div>
        <div className="stat"><dt>Return</dt><dd className={`num ${tone(s?.return_pct) ?? ''}`}>{pct(s?.return_pct)}</dd></div>
        <div className="stat"><dt>Banked P&amp;L</dt><dd className={`num ${tone(s?.pnl_lamports) ?? ''}`}>{s ? signedSol(Number(s.pnl_lamports)) : '–'}</dd></div>
        <div className="stat"><dt>Trades</dt><dd className="num">{s?.trades ?? 0}</dd></div>
        <div className="stat"><dt>Win rate</dt><dd className="num">{s?.closed ? `${Math.round((100 * s.wins) / s.closed)}%` : '–'}</dd></div>
      </dl>

      <div className="block">
        <h2>Recent trades</h2>
        {p.trades.length === 0 ? (
          <p className="notice">No trades yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th>When</th><th>Side</th><th>Token</th><th className="r">Amount</th><th className="r">SOL</th><th className="r">Market cap then</th></tr>
              </thead>
              <tbody>
                {p.trades.map((t, i) => (
                  <tr key={i}>
                    <td className="muted">{date(t.created_at)}</td>
                    <td className={t.side === 'buy' ? 'up' : 'down'}>{t.side === 'buy' ? 'Buy' : 'Sell'}</td>
                    <td>
                      <a href={`https://dexscreener.com/solana/${t.address}`} target="_blank" rel="noopener noreferrer">
                        {t.symbol ?? t.address.slice(0, 6)}
                      </a>
                    </td>
                    <td className="r num">{qty(Math.abs(Number(t.qty_atoms)) / 10 ** (t.decimals ?? 6))}</td>
                    <td className={`r num ${tone(Number(t.cash_lamports)) ?? ''}`}>{signedSol(Number(t.cash_lamports))}</td>
                    <td className="r num">{usd(t.mcap_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
