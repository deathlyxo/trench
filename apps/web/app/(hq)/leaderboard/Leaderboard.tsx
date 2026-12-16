'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import ChainTabs, { useChain } from '../../../components/ChainTabs';
import { Money, MoneyProvider } from '../../../components/Money';
import NotConnected from '../../../components/NotConnected';
import { pct, tone } from '../../../lib/format';
import { supabase } from '../../../lib/supabase';
import { useLiveTrades } from '../../../lib/useLiveTrades';

type Row = { rank: number; handle: string; return_pct: number; pnl_lamports: number; trades: number; wins: number; closed: number };

export default function Leaderboard() {
  const chain = useChain();
  return (
    <MoneyProvider chain={chain}>
      <ChainTabs />
      <Board />
    </MoneyProvider>
  );
}

function Board() {
  const chain = useChain();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supabase) return;
    setRows(null);
    loadBoard();
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: p } = await supabase!.from('profiles').select('handle').eq('user_id', data.user.id).maybeSingle();
      setMe(p?.handle ?? null);
    });
  }, [chain]); // eslint-disable-line react-hooks/exhaustive-deps -- loadBoard reads chain

  function loadBoard() {
    supabase?.rpc('leaderboard', { p_limit: 100, p_chain: chain }).then(({ data, error }) => {
      if (error) setError(error.message);
      else setRows(data as Row[]);
    });
  }
  // the board moves as people trade: your own fills instantly, everyone's every 15 s
  useLiveTrades(loadBoard);

  if (!supabase) return <NotConnected />;
  if (error) return <p className="notice">Couldn't load the leaderboard: {error}</p>;
  if (!rows) return <p className="notice">Loading…</p>;
  if (!rows.length)
    return (
      <div className="empty">
        <strong>Nobody's on the board yet</strong>
        Finish a trade (buy, then sell) with the Trench panel and you'll be first.
        <div>
          <Link href="/academy/your-first-paper-trade/" className="btn btn-primary">
            Make your first paper trade
          </Link>
        </div>
      </div>
    );

  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th className="rank">#</th>
            <th>Trader</th>
            <th className="r">Return</th>
            <th className="r">Banked P&amp;L</th>
            <th className="r">Trades</th>
            <th className="r" title="Share of fully closed positions that made money">
              Win rate
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.handle} className={r.handle === me ? 'me' : undefined}>
              <td className="rank num">{r.rank}</td>
              <td>
                <Link href={`/u/?h=${encodeURIComponent(r.handle)}`}>{r.handle}</Link>
              </td>
              <td className={`r num ${tone(Number(r.return_pct)) ?? ''}`}>{pct(Number(r.return_pct))}</td>
              <td className={`r num ${tone(Number(r.pnl_lamports)) ?? ''}`}><Money v={Number(r.pnl_lamports)} signed /></td>
              <td className="r num">{r.trades}</td>
              <td className="r num">{r.closed ? `${Math.round((100 * r.wins) / r.closed)}%` : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
