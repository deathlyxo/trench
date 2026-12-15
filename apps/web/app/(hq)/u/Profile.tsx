'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { createContext, useContext, useEffect, useId, useMemo, useState } from 'react';
import { exitValueLamports } from '../../../../../supabase/functions/_shared/fill.ts';
import { fetchMarket, type Market } from '../../../../../supabase/functions/_shared/market.ts';
import { nativeUsd } from '../../../lib/market';
import ChainTabs, { useChain } from '../../../components/ChainTabs';
import CoinIcon from '../../../components/CoinIcon';
import NotConnected from '../../../components/NotConnected';
import { age, date, markOf, pct, qty, signedSol, sol, tone, usd, type Chain } from '../../../lib/format';
import { supabase } from '../../../lib/supabase';
import { DEMO, DEMO_STYLE } from './demo';

type Trade = {
  side: 'buy' | 'sell'; symbol: string | null; address: string; decimals: number | null;
  qty_atoms: string; cash_lamports: string; mcap_usd: number | null; created_at: string;
};
type Close = { symbol: string | null; address: string; realised_lamports: string; return_pct: number | null; sold_at: string };
/** One coin from the first buy while flat until fully sold (or still open), like the extension's Activity. */
type Round = {
  symbol: string | null; address: string; opened_at: string; closed_at: string | null; last_at: string;
  buys: number; sells: number; spent_lamports: string; received_lamports: string;
  entry_mcap: number | null; exit_mcap: number | null;
};
type Holding = { symbol: string | null; address: string; decimals: number | null; qty_atoms: string; cost_lamports: string; opened_at: string };
export type ProfileData = {
  handle: string; avatar_url: string | null; banner_url: string | null; bio: string | null;
  is_public: boolean; is_me: boolean; joined_at: string;
  stats: { rank: number; return_pct: number; pnl_lamports: number; trades: number; wins: number; closed: number } | null;
  realised_lamports: string; sold_cost_lamports: string;
  pnl_series: { d: string; pnl: string }[];
  best: Close[]; worst: Close[]; holdings: Holding[];
  activity: { d: string; n: number }[];
  trades: Trade[];
  rounds?: Round[];
};
export type Style = {
  buys: number; sells: number; volume_lamports: string; avg_buy_lamports: string | null;
  avg_entry_mcap: number | null; avg_hold_seconds: number | null;
  top_coins?: { symbol: string | null; address: string; trades: number; volume_lamports: string; realised_lamports: string }[];
};

const safeImg = (u: string | null) => (u?.startsWith('https://') ? u : null);
// The chain the profile shows: amounts in its coin, coin links to its DexScreener pages.
const ChainCtx = createContext<Chain>('solana');
function useCoin() {
  const chain = useContext(ChainCtx);
  const mark = markOf(chain);
  return {
    chain,
    mark,
    sol: (n: number) => sol(n, mark),
    signed: (n: number) => signedSol(n, mark),
    url: (a: string) => `https://dexscreener.com/${chain}/${a}`,
  };
}
const name = (c: { symbol: string | null; address: string }) => c.symbol ?? c.address.slice(0, 6);

export default function Profile() {
  const params = useSearchParams();
  const handle = params.get('h') ?? '';
  const chain = useChain();
  // shortcut: ?demo shows sample data in local development, so the page can be reviewed before anyone trades
  const demo = process.env.NODE_ENV === 'development' && params.has('demo');
  const [p, setP] = useState<ProfileData | null | undefined>(undefined);
  const [style, setStyle] = useState<Style | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (demo) {
      setP(DEMO); // after mount: the sample's dates are relative to now
      setStyle(DEMO_STYLE);
      return;
    }
    if (!supabase || !handle) return;
    void Promise.all([
      supabase.rpc('public_profile', { p_handle: handle, p_chain: chain }),
      supabase.rpc('profile_style', { p_handle: handle, p_chain: chain }),
    ]).then(([prof, st]) => {
      if (prof.error) return setError(prof.error.message);
      setP(prof.data as ProfileData | null);
      setStyle((st.data as Style | null) ?? null); // the profile still works without it
    });
  }, [handle, demo, chain]);

  if (!demo && !supabase) return <NotConnected />;
  if (!demo && !handle) return <p className="notice">No trader picked. Find one on the leaderboard.</p>;
  if (error) return <p className="notice">Couldn't load this profile: {error}</p>;
  if (p === undefined) return <p className="notice">Loading…</p>;
  if (p === null)
    return (
      <div className="empty">
        <strong>No public trader called “{handle}”</strong>
        The handle may be misspelled, or the profile is private.
      </div>
    );
  return (
    <ChainCtx.Provider value={demo ? 'solana' : chain}>
      {!demo && <ChainTabs />}
      <ProfileView p={p} style={style} />
    </ChainCtx.Provider>
  );
}

/** What selling each held coin would return now, from live pools (display only: the server prices every fill). */
function useHoldingValues(holdings: Holding[], chain: Chain) {
  const [markets, setMarkets] = useState<Record<string, Market | null>>({});
  useEffect(() => {
    // shortcut: live values for SOL coins only (the site's market reader is Solana-only); BSC/RH holdings show –
    if (chain !== 'solana') return setMarkets(Object.fromEntries(holdings.map((h) => [h.address, null])));
    const tick = () =>
      holdings.forEach((h) =>
        fetchMarket(h.address).then(
          (m) => setMarkets((all) => ({ ...all, [h.address]: m })),
          () => setMarkets((all) => ({ ...all, [h.address]: null })),
        ),
      );
    tick();
    const id = setInterval(() => !document.hidden && tick(), 20_000);
    return () => clearInterval(id);
  }, [holdings, chain]);
  return useMemo(() => {
    const out: Record<string, number | null | undefined> = {};
    for (const h of holdings) {
      const m = markets[h.address];
      out[h.address] = m === undefined ? undefined : m === null ? null : Number(exitValueLamports({ ...m.pool, decimals: h.decimals ?? 6 }, BigInt(h.qty_atoms)));
    }
    return out;
  }, [holdings, markets]);
}

function ProfileView({ p, style }: { p: ProfileData; style: Style | null }) {
  const s = p.stats;
  const realised = Number(p.realised_lamports);
  const coin = useCoin();
  const values = useHoldingValues(p.holdings, coin.chain);
  const settled = p.holdings.every((h) => values[h.address] !== undefined);
  const unrealised = p.holdings.reduce((t, h) => (values[h.address] == null ? t : t + values[h.address]! - Number(h.cost_lamports)), 0);
  const total = realised + unrealised;
  const avatar = safeImg(p.avatar_url);
  const banner = safeImg(p.banner_url);
  const [copied, setCopied] = useState(false);

  const share = async () => {
    await navigator.clipboard?.writeText(location.href).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="pf">
      {/* who they are: a compact card, so the numbers get the rest of the screen */}
      <section className="pf-id">
        <div className="pf-cover" style={banner ? { backgroundImage: `url("${banner}")` } : undefined}>
          {!banner && <BannerArt seed={p.handle} />}
        </div>
        <div className="pf-id-body">
          <div className="pf-who">
            <div className="pf-head">
              {avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="pf-avatar" src={avatar} alt="" referrerPolicy="no-referrer" />
              ) : (
                <div className="pf-avatar" aria-hidden>{p.handle[0]!.toUpperCase()}</div>
              )}
              <div className="pf-name">
                <h1>{p.handle}</h1>
                <ul className="pf-chips">
                  {s && <li className="pf-chip hot">Rank #{s.rank}</li>}
                  <li className="pf-chip">Joined {new Date(p.joined_at).toLocaleDateString('en', { month: 'short', year: 'numeric' })}</li>
                  {!p.is_public && <li className="pf-chip">Private</li>}
                </ul>
              </div>
            </div>
            {p.bio && <p className="pf-bio">{p.bio}</p>}
            <span className="pf-actions">
              {p.is_me && <Link className="btn btn-glass btn-sm" href="/account/">Edit profile</Link>}
              <button className="btn btn-glass btn-sm" onClick={share}>{copied ? 'Link copied' : 'Share'}</button>
            </span>
          </div>

          {/* the one number everyone looks for first */}
          <div className="pf-total">
            <span className="pf-label">Total profit <span className="paper-tag">Paper</span></span>
            <span className={`pf-total-num num ${settled ? tone(total) ?? '' : ''}`}>{settled ? coin.signed(total) : '…'}</span>
            <dl className="pf-split">
              <div><dt>Banked</dt><dd className={`num ${tone(realised) ?? ''}`}>{coin.signed(realised)}</dd></div>
              <div><dt>In open coins</dt><dd className={`num ${settled ? tone(unrealised) ?? '' : ''}`}>{settled ? coin.signed(unrealised) : '…'}</dd></div>
              <div title="Leaderboard return on the paper SOL put in"><dt>Return</dt><dd className={`num ${tone(s?.return_pct) ?? ''}`}>{s ? pct(s.return_pct) : '–'}</dd></div>
            </dl>
          </div>
        </div>
      </section>

      {/* how they trade, in one row */}
      <dl className="pf-strip">
        <Cell label="Win rate" hint="Share of sold coins that made money"
          value={s?.closed ? `${Math.round((100 * s.wins) / s.closed)}%` : '–'}
          sub={s?.closed ? `${s.wins} of ${s.closed} sells won` : 'No sells yet'}
          meter={s?.closed ? s.wins / s.closed : undefined} />
        <Cell label="Trades" value={String(style ? style.buys + style.sells : s?.trades ?? 0)}
          sub={style ? `${style.buys} buys, ${style.sells} sells` : 'All time'} />
        <Cell label="Volume" hint="Paper SOL moved in and out of coins" value={style ? coin.sol(Number(style.volume_lamports)) : '–'} sub="All time" />
        <Cell label="Typical buy" value={style?.avg_buy_lamports ? coin.sol(Number(style.avg_buy_lamports)) : '–'} sub="Average size" />
        <Cell label="Buys in at" hint="Average market cap when they buy" value={usd(style?.avg_entry_mcap)} sub="Average market cap" />
        <Cell label="Holds for" hint="Average time from buying a coin to selling all of it" value={style?.avg_hold_seconds != null ? age(style.avg_hold_seconds) : '–'} sub="Average, sold coins" />
      </dl>

      <section className="pf-card pf-chart-card">
        <PnlChart series={p.pnl_series} joined={p.joined_at} />
      </section>
      <section className="pf-card pf-top">
        <TopTrades best={p.best} worst={p.worst} />
      </section>
      <section className="pf-card pf-coins">
        <TopCoins coins={style?.top_coins} />
      </section>
      <section className="pf-card pf-book">
        <Book holdings={p.holdings} values={values} rounds={p.rounds ?? []} />
      </section>
      <section className="pf-card pf-activity">
        <Activity days={p.activity} />
      </section>
    </div>
  );
}

function Cell({ label, value, sub, hint, meter }: { label: string; value: string; sub: string; hint?: string; meter?: number }) {
  return (
    <div className="pf-cell" title={hint}>
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
      {meter !== undefined && <dd className="pf-meter" aria-hidden><i style={{ width: `${Math.round(meter * 100)}%` }} /></dd>}
      <dd className="pf-cell-sub">{sub}</dd>
    </div>
  );
}

/** Default banner: candles drawn from the handle, so every trader's is their own. */
function BannerArt({ seed }: { seed: string }) {
  const candles = useMemo(() => {
    let h = 2166136261;
    for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) / 2 ** 32);
    let level = 70;
    return Array.from({ length: 48 }, (_, i) => {
      const open = level;
      level = Math.min(92, Math.max(14, level + (rnd() - 0.54) * 18));
      return { x: 6 + i * 21, open, close: level, wick: 2 + rnd() * 7 };
    });
  }, [seed]);
  return (
    <svg className="pf-cover-art" viewBox="0 0 1010 100" preserveAspectRatio="xMidYMid slice" aria-hidden>
      {candles.map((c, i) => {
        const top = Math.min(c.open, c.close);
        const body = Math.max(1.5, Math.abs(c.close - c.open));
        return (
          <g key={i} className={c.close <= c.open ? 'up' : 'down'}>
            <line x1={c.x + 4.5} x2={c.x + 4.5} y1={top - c.wick} y2={top + body + c.wick} />
            <rect x={c.x} y={top} width={9} height={body} rx={1} />
          </g>
        );
      })}
    </svg>
  );
}

const RANGES = [{ k: '7D', days: 7 }, { k: '30D', days: 30 }, { k: 'All', days: 0 }] as const;

function PnlChart({ series, joined }: { series: ProfileData['pnl_series']; joined: string }) {
  const coin = useCoin();
  const id = useId();
  const [range, setRange] = useState<(typeof RANGES)[number]['k']>('All');
  const pts = useMemo(() => {
    const all = [{ t: new Date(joined).getTime(), v: 0 }, ...series.map((s) => ({ t: new Date(s.d).getTime() + 86_399_000, v: Number(s.pnl) }))];
    all.push({ t: Date.now(), v: all[all.length - 1]!.v }); // carry the latest total to today
    const days = RANGES.find((r) => r.k === range)!.days;
    if (!days) return all;
    const from = Date.now() - days * 86_400_000;
    const before = [...all].reverse().find((q) => q.t <= from);
    return [{ t: from, v: before?.v ?? 0 }, ...all.filter((q) => q.t > from)];
  }, [series, joined, range]);

  const W = 720, H = 240, pad = 12;
  const t0 = pts[0]!.t, t1 = pts[pts.length - 1]!.t;
  const vs = pts.map((q) => q.v);
  const lo = Math.min(0, ...vs), hi = Math.max(0, ...vs);
  const span = hi - lo || 1;
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W;
  const y = (v: number) => pad + (1 - (v - lo) / span) * (H - pad * 2);
  // a step line: banked profit only changes when something is sold
  let d = `M${x(pts[0]!.t).toFixed(1)},${y(pts[0]!.v).toFixed(1)}`;
  for (const q of pts.slice(1)) d += `H${x(q.t).toFixed(1)}V${y(q.v).toFixed(1)}`;
  const last = pts[pts.length - 1]!.v;
  const change = last - pts[0]!.v;
  const color = last >= 0 ? 'var(--up)' : 'var(--down)';
  const fmt = (t: number) => new Date(t).toLocaleDateString('en', { month: 'short', day: 'numeric' });

  return (
    <>
      <div className="pf-card-head">
        <div>
          <h2>Banked profit</h2>
          <p className="pf-sub-line">
            <span className={`num ${tone(change) ?? ''}`}>{coin.signed(change)}</span>{' '}
            {range === 'All' ? 'since joining' : `in the last ${range === '7D' ? '7 days' : '30 days'}`}
          </p>
        </div>
        <div className="pf-seg" role="tablist" aria-label="Time range">
          {RANGES.map((r) => (
            <button key={r.k} role="tab" aria-selected={range === r.k} onClick={() => setRange(r.k)}>{r.k}</button>
          ))}
        </div>
      </div>
      <div className="pf-chart-wrap">
        <svg className="pf-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Banked profit: ${coin.signed(last)}`}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.3" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75].map((g) => <line key={g} className="pf-gridline" x1="0" x2={W} y1={pad + g * (H - pad * 2)} y2={pad + g * (H - pad * 2)} />)}
          <line className="pf-zero" x1="0" x2={W} y1={y(0)} y2={y(0)} />
          <path d={`${d}V${y(lo)}H0Z`} fill={`url(#${id})`} />
          <path className="pf-line" d={d} fill="none" stroke={color} />
        </svg>
        {hi > 0 && <span className="pf-axis num" style={{ top: `${(y(hi) / H) * 100}%` }}>{coin.signed(hi)}</span>}
        {lo < 0 && <span className="pf-axis num" style={{ top: `${(y(lo) / H) * 100}%` }}>{coin.signed(lo)}</span>}
        {series.length === 0 && <p className="pf-chart-empty">The line starts moving with the first coin sold.</p>}
      </div>
      <div className="pf-dates muted"><span>{fmt(t0)}</span><span>Today</span></div>
    </>
  );
}

function TopTrades({ best, worst }: { best: Close[]; worst: Close[] }) {
  const coin = useCoin();
  const [view, setView] = useState<'best' | 'worst'>('best');
  const rows = view === 'best' ? best : worst;
  const max = Math.max(1, ...rows.map((r) => Math.abs(Number(r.realised_lamports))));
  return (
    <>
      <div className="pf-card-head">
        <h2>Top trades</h2>
        <div className="pf-seg" role="tablist" aria-label="Show">
          <button role="tab" aria-selected={view === 'best'} onClick={() => setView('best')}>Wins</button>
          <button role="tab" aria-selected={view === 'worst'} onClick={() => setView('worst')}>Losses</button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="pf-empty">{view === 'best' ? 'No winning sells yet.' : 'No losing sells yet.'} Each coin shows here once it’s sold.</p>
      ) : (
        <ol className="pf-trades">
          {rows.map((r, i) => {
            const v = Number(r.realised_lamports);
            return (
              <li key={r.address}>
                <span className="pf-place num">{i + 1}</span>
                <CoinIcon coin={{ icon: null, symbol: r.symbol ?? '?' }} size={34} />
                <span className="pf-coin">
                  <a href={coin.url(r.address)} target="_blank" rel="noopener noreferrer">{name(r)}</a>
                  <span className="muted">Sold {new Date(r.sold_at).toLocaleDateString('en', { month: 'short', day: 'numeric' })}</span>
                </span>
                <span className="pf-amt">
                  <b className={`num ${tone(v) ?? ''}`}>{coin.signed(v)}</b>
                  <span className={`num ${tone(r.return_pct) ?? ''}`}>{pct(r.return_pct, 0)}</span>
                </span>
                <span className={`pf-bar ${tone(v) ?? ''}`} style={{ width: `${(100 * Math.abs(v)) / max}%` }} aria-hidden />
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}

function TopCoins({ coins }: { coins: Style['top_coins'] }) {
  const coin = useCoin();
  return (
    <>
      <div className="pf-card-head"><h2>Most traded</h2><span className="muted pf-head-note">Banked profit</span></div>
      {!coins?.length ? (
        <p className="pf-empty">Their most traded coins show here after a few trades.</p>
      ) : (
        <ol className="pf-trades">
          {coins.map((c) => {
            const v = Number(c.realised_lamports);
            return (
              <li key={c.address}>
                <CoinIcon coin={{ icon: null, symbol: c.symbol ?? '?' }} size={30} />
                <span className="pf-coin">
                  <a href={coin.url(c.address)} target="_blank" rel="noopener noreferrer">{name(c)}</a>
                  <span className="muted">{c.trades} trades · {coin.sol(Number(c.volume_lamports))} volume</span>
                </span>
                <b className={`num ${tone(v) ?? ''}`}>{v ? coin.signed(v) : '–'}</b>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}

/** How long a round was held: seconds for quick flips, then minutes, hours, days. */
const held = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : age(ms / 1000));

function Book({ holdings, values, rounds }: { holdings: Holding[]; values: Record<string, number | null | undefined>; rounds: Round[] }) {
  const coin = useCoin();
  const [tab, setTab] = useState<'holding' | 'history'>(holdings.length ? 'holding' : 'history');
  // trade history amounts: the chain's coin or USD (at today's coin price, like the extension)
  const [unit, setUnit] = useState<'coin' | 'usd'>('coin');
  const [coinUsd, setCoinUsd] = useState<number | null>(null);
  useEffect(() => {
    if (unit === 'usd' && coinUsd == null) void nativeUsd(coin.chain).then(setCoinUsd, () => setCoinUsd(null));
  }, [unit, coinUsd, coin.chain]);
  const money = (lamports: number) =>
    unit === 'usd' ? (coinUsd == null ? '…' : `${lamports > 0 ? '+' : lamports < 0 ? '−' : ''}${usd(Math.abs(lamports / 1e9) * coinUsd)}`) : coin.signed(lamports);
  const moneyIn = (lamports: number) => (unit === 'usd' ? (coinUsd == null ? '…' : usd((lamports / 1e9) * coinUsd)) : coin.sol(lamports));
  return (
    <>
      <div className="pf-card-head">
        <div className="pf-seg" role="tablist">
          <button role="tab" aria-selected={tab === 'holding'} onClick={() => setTab('holding')}>Holding <span className="pf-count">{holdings.length}</span></button>
          <button role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}>Trade history</button>
        </div>
        {tab === 'history' && (
          <button className="pf-unit" onClick={() => setUnit(unit === 'coin' ? 'usd' : 'coin')} title="Show amounts in the chain's coin or in USD">
            {unit === 'coin' ? coin.mark.trim() : '$'} ⇄
          </button>
        )}
      </div>
      {tab === 'holding' ? (
        holdings.length === 0 ? (
          <p className="pf-empty">Not holding any coins right now.</p>
        ) : (
          <div className="table-wrap">
            <table className="data pf-table">
              <thead><tr><th>Coin</th><th className="r">Paid</th><th className="r" title="What selling all of it would return now">Worth now</th><th className="r">Profit</th></tr></thead>
              <tbody>
                {holdings.map((h) => {
                  const v = values[h.address];
                  const cost = Number(h.cost_lamports);
                  const pnl = v == null ? null : v - cost;
                  return (
                    <tr key={h.address}>
                      <td>
                        <span className="pf-coin-cell">
                          <CoinIcon coin={{ icon: null, symbol: h.symbol ?? '?' }} size={30} />
                          <span>
                            <a href={coin.url(h.address)} target="_blank" rel="noopener noreferrer">{name(h)}</a>
                            <span className="muted">{qty(Number(h.qty_atoms) / 10 ** (h.decimals ?? 6))} held · {age((Date.now() - new Date(h.opened_at).getTime()) / 1000)}</span>
                          </span>
                        </span>
                      </td>
                      <td className="r num">{coin.sol(cost)}</td>
                      <td className="r num">{v === undefined ? '…' : v === null ? '–' : coin.sol(v)}</td>
                      <td className={`r num ${tone(pnl) ?? ''}`}>
                        {pnl == null ? '–' : <>{coin.signed(pnl)}<span className="pf-table-sub">{pct((100 * pnl) / cost, 0)}</span></>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : rounds.length === 0 ? (
        <p className="pf-empty">No trades yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="data pf-table">
            <thead><tr><th>Coin</th><th className="r">Entry → exit MC</th><th className="r">Opened</th><th className="r">Held</th><th className="r">P&amp;L</th></tr></thead>
            <tbody>
              {rounds.map((r) => {
                const spent = Number(r.spent_lamports);
                const pnl = Number(r.received_lamports) - spent;
                const open = r.closed_at == null;
                return (
                  <tr key={`${r.address}-${r.opened_at}`} title={`${r.buys} buy${r.buys === 1 ? '' : 's'}, ${r.sells} sell${r.sells === 1 ? '' : 's'}`}>
                    <td>
                      <span className="pf-coin-cell">
                        <CoinIcon coin={{ icon: null, symbol: r.symbol ?? '?' }} size={30} />
                        <span>
                          <a href={coin.url(r.address)} target="_blank" rel="noopener noreferrer">{name(r)}</a>
                          <span className="muted">in {moneyIn(spent)}</span>
                        </span>
                      </span>
                    </td>
                    <td className="r num">{usd(r.entry_mcap)} → {open ? 'open' : usd(r.exit_mcap)}</td>
                    <td className="r muted">{date(r.opened_at)}</td>
                    <td className="r num">{held(new Date(open ? Date.now() : r.closed_at!).getTime() - new Date(r.opened_at).getTime())}</td>
                    <td className={`r num ${open ? '' : tone(pnl) ?? ''}`}>
                      {open ? <span className="muted">Open</span> : <>{money(pnl)}<span className="pf-table-sub">{pct(spent ? (100 * pnl) / spent : 0, 0)}</span></>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** 26 weeks of days (UTC), Monday at the top; brighter means more trades that day. */
function Activity({ days }: { days: ProfileData['activity'] }) {
  const WEEKS = 26;
  const counts = new Map(days.map((d) => [d.d, d.n]));
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const end = new Date(today);
  end.setUTCDate(end.getUTCDate() + (6 - ((end.getUTCDay() + 6) % 7))); // the Sunday ending this week
  const cells: { key: string; n: number; future: boolean }[] = [];
  for (let i = WEEKS * 7 - 1; i >= 0; i--) {
    const d = new Date(end);
    d.setUTCDate(end.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    cells.push({ key, n: counts.get(key) ?? 0, future: d > today });
  }
  // longest run of consecutive trading days in the window
  let streak = 0, run = 0;
  for (const c of cells) if (!c.future) { run = c.n ? run + 1 : 0; streak = Math.max(streak, run); }
  const level = (n: number) => (n === 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : n < 10 ? 3 : 4);
  const active = cells.filter((c) => c.n > 0).length;

  return (
    <>
      <div className="pf-card-head"><h2>Activity</h2><span className="muted pf-head-note">Last {WEEKS} weeks</span></div>
      <div className="pf-act" style={{ gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))` }} role="img" aria-label={`Traded on ${active} of the last ${WEEKS * 7} days`}>
        {cells.map((c) => (
          <i key={c.key} className={c.future ? 'future' : `l${level(c.n)}`} title={c.future ? undefined : `${c.key}: ${c.n} trade${c.n === 1 ? '' : 's'}`} />
        ))}
      </div>
      <dl className="pf-facts">
        <div><dt>Days traded</dt><dd className="num">{active}</dd></div>
        <div><dt>Longest streak</dt><dd className="num">{streak} {streak === 1 ? 'day' : 'days'}</dd></div>
      </dl>
    </>
  );
}
