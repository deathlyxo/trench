'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { exitValueLamports } from '../../../../../supabase/functions/_shared/fill.ts';
import { fetchMarket, type Market } from '../../../../../supabase/functions/_shared/market.ts';
import NotConnected from '../../../components/NotConnected';
import { date, pct, qty, sol, signedSol, tone } from '../../../lib/format';
import { supabase } from '../../../lib/supabase';

type Token = { address: string; symbol: string | null; decimals: number | null; safety: { sell_blocked?: boolean } | null };
type Position = { qty_atoms: string; cost_lamports: string; realised_lamports: string; tokens: Token };
type Trade = {
  id: string; side: 'buy' | 'sell'; status: string; qty_atoms: string; cash_lamports: string;
  impact_bps: number | null; slippage_bps: number | null; created_at: string; tokens: Token;
};
type State = { cash: number; capital: number; positions: Position[]; trades: Trade[] };

const STATUS: Record<string, string> = {
  filled: 'Filled', failed_slippage: 'Slippage exceeded', failed_pool_cap: 'Too big for pool',
  failed_no_liquidity: 'No liquidity', failed_honeypot: 'Sell blocked', failed_stale: 'No fresh price',
  failed_insufficient: 'Not enough balance', pending: 'Processing',
};

export default function Portfolio() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [data, setData] = useState<State | null | undefined>(undefined);
  const [markets, setMarkets] = useState<Record<string, Market | null>>({});
  const [error, setError] = useState('');

  async function load() {
    const { data: u } = await supabase!.auth.getUser();
    setSignedIn(Boolean(u.user));
    if (!u.user) return;
    const { data: acct, error } = await supabase!
      .from('accounts').select('id, cash::text').eq('kind', 'practice').eq('chain', 'solana').maybeSingle();
    if (error) return setError(error.message);
    if (!acct) return setData(null);
    const tokenCols = 'tokens(address, symbol, decimals, safety)';
    const [pos, trades, ledger] = await Promise.all([
      supabase!.from('positions').select(`qty_atoms::text, cost_lamports::text, realised_lamports::text, ${tokenCols}`)
        .eq('account_id', acct.id).order('updated_at', { ascending: false }),
      supabase!.from('trades').select(`id, side, status, qty_atoms::text, cash_lamports::text, impact_bps, slippage_bps, created_at, ${tokenCols}`)
        .eq('account_id', acct.id).order('created_at', { ascending: false }).limit(100),
      supabase!.from('ledger').select('delta::text').eq('account_id', acct.id).in('reason', ['open', 'refill', 'rebuy']),
    ]);
    const err = pos.error ?? trades.error ?? ledger.error;
    if (err) return setError(err.message);
    setData({
      cash: Number(acct.cash),
      capital: (ledger.data ?? []).reduce((s, l) => s + Number(l.delta), 0),
      positions: pos.data as unknown as Position[],
      trades: trades.data as unknown as Trade[],
    });
  }

  useEffect(() => {
    if (!supabase) return;
    void load();
    const { data: sub } = supabase.auth.onAuthStateChange(() => void load());
    return () => sub.subscription.unsubscribe();
  }, []);

  // live prices for open positions (display only; the server prices every fill itself)
  useEffect(() => {
    const open = data?.positions.filter((p) => BigInt(p.qty_atoms) > 0n) ?? [];
    const tick = () =>
      open.forEach((p) =>
        fetchMarket(p.tokens.address).then((m) => setMarkets((all) => ({ ...all, [p.tokens.address]: m })), () => {}),
      );
    tick();
    const id = setInterval(() => !document.hidden && tick(), 15_000);
    return () => clearInterval(id);
  }, [data]);

  async function openAccount() {
    const { error } = await supabase!.rpc('open_practice_account');
    if (error) setError(error.message);
    else void load();
  }

  if (!supabase) return <NotConnected />;
  if (error) return <p className="notice">Couldn't load your portfolio: {error}</p>;
  if (signedIn === false)
    return (
      <div className="empty">
        <strong>Sign in to see your portfolio</strong>
        Your paper balance, positions and trade history live here.
        <div><Link href="/account/" className="btn btn-primary">Sign in</Link></div>
      </div>
    );
  if (data === undefined) return <p className="notice">Loading…</p>;
  if (data === null)
    return (
      <div className="empty">
        <strong>Open your practice account</strong>
        You get 10 paper SOL. It's fake money, so there's no deposit and no wallet.
        <div><button className="btn btn-primary" onClick={openAccount}>Open practice account</button></div>
      </div>
    );

  const open = data.positions.filter((p) => BigInt(p.qty_atoms) > 0n);
  const value = (p: Position) => {
    const m = markets[p.tokens.address];
    if (!m || p.tokens.safety?.sell_blocked) return p.tokens.safety?.sell_blocked ? 0 : null;
    return Number(exitValueLamports({ ...m.pool, decimals: p.tokens.decimals ?? 6 }, BigInt(p.qty_atoms)));
  };
  const openValue = open.reduce((s, p) => s + (value(p) ?? 0), 0);
  const priced = open.every((p) => value(p) !== null);
  const equity = data.cash + openValue;
  const pnl = equity - data.capital;

  return (
    <>
      <dl className="stats paper">
        <div className="stat"><dt>Paper SOL</dt><dd className="num">{sol(data.cash)}</dd></div>
        <div className="stat"><dt>Open positions</dt><dd className="num">{priced ? sol(openValue) : '…'}</dd></div>
        <div className="stat"><dt title="Cash plus what selling everything would return now">Total value</dt><dd className="num">{priced ? sol(equity) : '…'}</dd></div>
        <div className="stat">
          <dt>P&amp;L</dt>
          <dd className={`num ${priced ? tone(pnl) ?? '' : ''}`}>{priced ? `${signedSol(pnl)} (${pct((100 * pnl) / data.capital)})` : '…'}</dd>
        </div>
      </dl>

      <div className="block">
        <h2>Open positions</h2>
        {open.length === 0 ? (
          <p className="notice">No open positions. Open a token page with the Trench panel to place a paper trade.</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th>Token</th><th className="r">Holding</th><th className="r">Cost</th><th className="r" title="What selling everything would return now, after price impact">Exit value</th><th className="r">Unrealised</th></tr>
              </thead>
              <tbody>
                {open.map((p) => {
                  const v = value(p);
                  const cost = Number(p.cost_lamports);
                  return (
                    <tr key={p.tokens.address}>
                      <td><a href={`https://dexscreener.com/solana/${p.tokens.address}`} target="_blank" rel="noopener noreferrer">{p.tokens.symbol ?? p.tokens.address.slice(0, 6)}</a></td>
                      <td className="r num">{qty(Number(p.qty_atoms) / 10 ** (p.tokens.decimals ?? 6))}</td>
                      <td className="r num">{sol(cost)}</td>
                      <td className="r num">{v === null ? '…' : sol(v)}</td>
                      <td className={`r num ${v === null ? '' : tone(v - cost) ?? ''}`}>
                        {v === null ? '…' : `${signedSol(v - cost)} (${pct((100 * (v - cost)) / cost, 0)})`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="block">
        <h2>Trade history</h2>
        {data.trades.length === 0 ? (
          <p className="notice">No trades yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th>When</th><th>Side</th><th>Token</th><th className="r">Amount</th><th className="r">SOL</th><th className="r">Impact</th><th>Result</th></tr>
              </thead>
              <tbody>
                {data.trades.map((t) => (
                  <tr key={t.id}>
                    <td className="muted">{date(t.created_at)}</td>
                    <td className={t.side === 'buy' ? 'up' : 'down'}>{t.side === 'buy' ? 'Buy' : 'Sell'}</td>
                    <td>{t.tokens.symbol ?? t.tokens.address.slice(0, 6)}</td>
                    <td className="r num">{t.status === 'filled' ? qty(Math.abs(Number(t.qty_atoms)) / 10 ** (t.tokens.decimals ?? 6)) : '–'}</td>
                    <td className={`r num ${tone(Number(t.cash_lamports)) ?? ''}`}>{signedSol(Number(t.cash_lamports))}</td>
                    <td className="r num">{t.impact_bps == null ? '–' : `${(t.impact_bps / 100).toFixed(1)}%`}</td>
                    <td className={t.status === 'filled' ? '' : 'down'}>{STATUS[t.status] ?? t.status}</td>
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
