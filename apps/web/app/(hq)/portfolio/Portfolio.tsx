'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import ChainTabs, { useChain } from '../../../components/ChainTabs';
import CoinPic from '../../../components/CoinPic';
import { Money, MoneyProvider } from '../../../components/Money';
import NotConnected from '../../../components/NotConnected';
import RoundsTable, { type Round } from '../../../components/RoundsTable';
import { TICKER, pct, qty, tone, type Chain } from '../../../lib/format';
import { exitUnits, readHolding, type Reading } from '../../../lib/holdings';
import { supabase } from '../../../lib/supabase';
import { useLiveTrades } from '../../../lib/useLiveTrades';

type Token = { address: string; symbol: string | null; decimals: number | null; safety: { sell_blocked?: boolean } | null };
type Position = { qty_atoms: string; cost_lamports: string; realised_lamports: string; tokens: Token };
type State = { cash: number; capital: number; positions: Position[]; rounds: Round[] };

/** What a new practice account starts with on each chain (the extension's paper wallet starts the same). */
const START: Record<Chain, string> = { solana: '10 SOL', bsc: '1.5 BNB', robinhood: '0.4 ETH' };

export default function Portfolio() {
  const chain = useChain();
  return (
    <MoneyProvider chain={chain}>
      <ChainTabs />
      <Account key={chain} chain={chain} />
    </MoneyProvider>
  );
}

function Account({ chain }: { chain: Chain }) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [data, setData] = useState<State | null | undefined>(undefined);
  const [markets, setMarkets] = useState<Record<string, Reading | null>>({});
  const [error, setError] = useState('');

  async function load() {
    const { data: u } = await supabase!.auth.getUser();
    setSignedIn(Boolean(u.user));
    if (!u.user) return;
    const { data: acct, error } = await supabase!
      .from('accounts').select('id, cash::text').eq('kind', 'practice').eq('chain', chain).maybeSingle();
    if (error) return setError(error.message);
    if (!acct) return setData(null);
    const [pos, rounds, ledger] = await Promise.all([
      supabase!.from('positions').select('qty_atoms::text, cost_lamports::text, realised_lamports::text, tokens(address, symbol, decimals, safety)')
        .eq('account_id', acct.id).order('updated_at', { ascending: false }),
      supabase!.rpc('my_rounds', { p_chain: chain }),
      supabase!.from('ledger').select('delta::text').eq('account_id', acct.id).in('reason', ['open', 'refill', 'rebuy']),
    ]);
    const err = pos.error ?? rounds.error ?? ledger.error;
    if (err) return setError(err.message);
    setData({
      cash: Number(acct.cash),
      capital: (ledger.data ?? []).reduce((s, l) => s + Number(l.delta), 0),
      positions: pos.data as unknown as Position[],
      rounds: (rounds.data as Round[] | null) ?? [],
    });
  }

  useEffect(() => {
    if (!supabase) return;
    void load();
    const { data: sub } = supabase.auth.onAuthStateChange(() => void load());
    return () => sub.subscription.unsubscribe();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- keyed by chain: remounts on a chain switch

  // live prices for open positions (display only; the server prices every fill itself)
  useEffect(() => {
    const open = data?.positions.filter((p) => BigInt(p.qty_atoms) > 0n) ?? [];
    const tick = () =>
      open.forEach((p) =>
        readHolding(chain, p.tokens.address).then(
          (m) => setMarkets((all) => ({ ...all, [p.tokens.address]: m })),
          () => setMarkets((all) => ({ ...all, [p.tokens.address]: all[p.tokens.address] ?? null })), // keep the last good one
        ),
      );
    tick();
    const id = setInterval(() => !document.hidden && tick(), 15_000);
    return () => clearInterval(id);
  }, [data, chain]);

  // new fills show without a refresh (your own trades arrive through Realtime)
  useLiveTrades(() => void load());

  async function openAccount() {
    const { error } = await supabase!.rpc('open_practice_account', { p_chain: chain });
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
        <strong>No {TICKER[chain]} practice account yet</strong>
        It opens by itself with your first trade from the Trench extension on this chain, or open it now: you get {START[chain]} of fake money.
        <div><button className="btn btn-primary" onClick={openAccount}>Open practice account</button></div>
      </div>
    );

  const open = data.positions.filter((p) => BigInt(p.qty_atoms) > 0n);
  const waiting = '…';
  const value = (p: Position) => {
    if (p.tokens.safety?.sell_blocked) return 0;
    const m = markets[p.tokens.address];
    return m === undefined ? null : exitUnits(m, BigInt(p.qty_atoms), p.tokens.decimals);
  };
  const openValue = open.reduce((s, p) => s + (value(p) ?? 0), 0);
  // totals wait until every coin's lookup has answered; a coin no source prices counts as 0 (and shows –)
  const priced = open.every((p) => p.tokens.safety?.sell_blocked || markets[p.tokens.address] !== undefined);
  const shown = (p: Position) => (markets[p.tokens.address] === undefined ? waiting : '–');
  const equity = data.cash + openValue;
  const pnl = equity - data.capital;

  return (
    <>
      <dl className="stats paper">
        <div className="stat"><dt>Paper {TICKER[chain]}</dt><dd className="num"><Money v={data.cash} /></dd></div>
        <div className="stat"><dt>Open positions</dt><dd className="num">{priced ? <Money v={openValue} /> : open.length ? waiting : <Money v={0} />}</dd></div>
        <div className="stat"><dt title="Cash plus what selling everything would return now">Total value</dt><dd className="num">{priced || !open.length ? <Money v={equity} /> : waiting}</dd></div>
        <div className="stat">
          <dt>P&amp;L</dt>
          <dd className={`num ${priced || !open.length ? tone(pnl) ?? '' : ''}`}>
            {priced || !open.length ? <><Money v={pnl} signed /> ({pct((100 * pnl) / data.capital)})</> : waiting}
          </dd>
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
                      <td>
                        <span className="pf-coin-cell">
                          <CoinPic chain={chain} address={p.tokens.address} symbol={p.tokens.symbol ?? '?'} />
                          <a href={`https://dexscreener.com/${chain}/${p.tokens.address}`} target="_blank" rel="noopener noreferrer">{p.tokens.symbol ?? p.tokens.address.slice(0, 6)}</a>
                        </span>
                      </td>
                      <td className="r num">{qty(Number(p.qty_atoms) / 10 ** (p.tokens.decimals ?? 6))}</td>
                      <td className="r num"><Money v={cost} /></td>
                      <td className="r num">{v === null ? shown(p) : <Money v={v} />}</td>
                      <td className={`r num ${v === null ? '' : tone(v - cost) ?? ''}`}>
                        {v === null ? shown(p) : <><Money v={v - cost} signed /> ({pct((100 * (v - cost)) / cost, 0)})</>}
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
        <RoundsTable rounds={data.rounds} />
      </div>
    </>
  );
}
