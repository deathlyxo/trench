'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { createContext, useContext, useEffect, useId, useMemo, useState } from 'react';
import ChainTabs, { useChain } from '../../../components/ChainTabs';
import CoinPic from '../../../components/CoinPic';
import { Money, MoneyProvider } from '../../../components/Money';
import RoundsTable, { type Round } from '../../../components/RoundsTable';
import NotConnected from '../../../components/NotConnected';
import { TICKER, age, date, pct, qty, signedSol, sol, tone, usd, type Chain } from '../../../lib/format';
import { exitUnits, readHolding, type Reading } from '../../../lib/holdings';
import { supabase } from '../../../lib/supabase';
import { useLiveTrades } from '../../../lib/useLiveTrades';
import { DEMO, DEMO_STYLE } from './demo';

type Trade = {
  side: 'buy' | 'sell'; symbol: string | null; address: string; decimals: number | null;
  qty_atoms: string; cash_lamports: string; mcap_usd: number | null; created_at: string;
};
type Close = { symbol: string | null; address: string; realised_lamports: string; return_pct: number | null; sold_at: string };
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
  /** round trips: a coin bought while flat and sold out (more entries inside one count once); open ones too */
  trades?: number; buys: number; sells: number; volume_lamports: string; avg_buy_lamports: string | null;
  avg_entry_mcap: number | null; avg_hold_seconds: number | null;
  top_coins?: { symbol: string | null; address: string; trades: number; volume_lamports: string; realised_lamports: string }[];
};

const safeImg = (u: string | null) => (u?.startsWith('https://') ? u : null);
// The chain the profile shows: amounts in its coin, coin links to its DexScreener pages.
const ChainCtx = createContext<Chain>('solana');
function useCoin() {
  const chain = useContext(ChainCtx);
  const ticker = TICKER[chain];
  return {
    chain,
    sol: (n: number) => sol(n, ticker),
    signed: (n: number) => signedSol(n, ticker),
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
    void load();
  }, [handle, demo, chain]); // eslint-disable-line react-hooks/exhaustive-deps -- load reads the same three

  function load() {
    if (!supabase || !handle || demo) return;
    void Promise.all([
      supabase.rpc('public_profile', { p_handle: handle, p_chain: chain }),
      supabase.rpc('profile_style', { p_handle: handle, p_chain: chain }),
    ]).then(([prof, st]) => {
      if (prof.error) return setError(prof.error.message);
      setP(prof.data as ProfileData | null);
      setStyle((st.data as Style | null) ?? null); // the profile still works without it
    });
  }
  // new fills show without a refresh: instantly on your own profile, every 15 s on others'
  useLiveTrades(load, !demo && Boolean(handle));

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
      <MoneyProvider chain={demo ? 'solana' : chain}>
      {!demo && <ChainTabs />}
      <ProfileView p={p} style={style} />
      </MoneyProvider>
    </ChainCtx.Provider>
  );
}

/** What selling each held coin would return now, from live pools (display only: the server prices every fill). */
function useHoldingValues(holdings: Holding[], chain: Chain) {
  const [markets, setMarkets] = useState<Record<string, Reading | null>>({});
  useEffect(() => {
    const tick = () =>
      holdings.forEach((h) =>
        readHolding(chain, h.address).then(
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
      out[h.address] = m === undefined ? undefined : exitUnits(m, BigInt(h.qty_atoms), h.decimals);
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
            <span className={`pf-total-num num ${settled ? tone(total) ?? '' : ''}`}>{settled ? <Money v={total} signed /> : '…'}</span>
            <dl className="pf-split">
              <div><dt>Banked</dt><dd className={`num ${tone(realised) ?? ''}`}><Money v={realised} signed /></dd></div>
              <div><dt>In open coins</dt><dd className={`num ${settled ? tone(unrealised) ?? '' : ''}`}>{settled ? <Money v={unrealised} signed /> : '…'}</dd></div>
              <div title="Leaderboard return on the paper SOL put in"><dt>Return</dt><dd className={`num ${tone(s?.return_pct) ?? ''}`}>{s ? pct(s.return_pct) : '–'}</dd></div>
            </dl>
          </div>
        </div>
      </section>

      {/* how they trade, in one row */}
      <dl className="pf-strip">
        <Cell label="Win rate" hint="Share of sold coins that made money"
          value={s?.closed ? `${Math.round((100 * s.wins) / s.closed)}%` : '–'}
          sub={s?.closed ? `${s.wins} of ${s.closed} trades won (±5% is breakeven)` : 'No closed trades yet'}
          meter={s?.closed ? s.wins / s.closed : undefined} />
        <Cell label="Trades" value={String(style?.trades ?? s?.trades ?? 0)}
          sub={style ? `${style.buys} buys, ${style.sells} sells` : 'All time'} />
        <Cell label="Volume" hint="Paper SOL moved in and out of coins" value={style ? <Money v={Number(style.volume_lamports)} /> : '–'} sub="All time" />
        <Cell label="Typical buy" value={style?.avg_buy_lamports ? <Money v={Number(style.avg_buy_lamports)} /> : '–'} sub="Average size" />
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
        <PnlCalendar series={p.pnl_series} joined={p.joined_at} />
      </section>
    </div>
  );
}

function Cell({ label, value, sub, hint, meter }: { label: string; value: React.ReactNode; sub: string; hint?: string; meter?: number }) {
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
            <span className={`num ${tone(change) ?? ''}`}><Money v={change} signed /></span>{' '}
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
        {hi > 0 && <span className="pf-axis num" style={{ top: `${(y(hi) / H) * 100}%` }}><Money v={hi} signed /></span>}
        {lo < 0 && <span className="pf-axis num" style={{ top: `${(y(lo) / H) * 100}%` }}><Money v={lo} signed /></span>}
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
                <CoinPic chain={coin.chain} address={r.address} symbol={r.symbol ?? '?'} size={34} />
                <span className="pf-coin">
                  <a href={coin.url(r.address)} target="_blank" rel="noopener noreferrer">{name(r)}</a>
                  <span className="muted">Sold {new Date(r.sold_at).toLocaleDateString('en', { month: 'short', day: 'numeric' })}</span>
                </span>
                <span className="pf-amt">
                  <b className={`num ${tone(v) ?? ''}`}><Money v={v} signed /></b>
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
                <CoinPic chain={coin.chain} address={c.address} symbol={c.symbol ?? '?'} />
                <span className="pf-coin">
                  <a href={coin.url(c.address)} target="_blank" rel="noopener noreferrer">{name(c)}</a>
                  <span className="muted">{c.trades} trades · <Money v={Number(c.volume_lamports)} /> volume</span>
                </span>
                <b className={`num ${tone(v) ?? ''}`}>{v ? <Money v={v} signed /> : '–'}</b>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}

function Book({ holdings, values, rounds }: { holdings: Holding[]; values: Record<string, number | null | undefined>; rounds: Round[] }) {
  const coin = useCoin();
  const [tab, setTab] = useState<'holding' | 'history'>(holdings.length ? 'holding' : 'history');
  return (
    <>
      <div className="pf-card-head">
        <div className="pf-seg" role="tablist">
          <button role="tab" aria-selected={tab === 'holding'} onClick={() => setTab('holding')}>Holding <span className="pf-count">{holdings.length}</span></button>
          <button role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}>Trade history</button>
        </div>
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
                          <CoinPic chain={coin.chain} address={h.address} symbol={h.symbol ?? '?'} />
                          <span>
                            <a href={coin.url(h.address)} target="_blank" rel="noopener noreferrer">{name(h)}</a>
                            <span className="muted">{qty(Number(h.qty_atoms) / 10 ** (h.decimals ?? 6))} held · {age((Date.now() - new Date(h.opened_at).getTime()) / 1000)}</span>
                          </span>
                        </span>
                      </td>
                      <td className="r num"><Money v={cost} /></td>
                      <td className="r num">{v === undefined ? '…' : v === null ? '–' : <Money v={v} />}</td>
                      <td className={`r num ${tone(pnl) ?? ''}`}>
                        {pnl == null ? '–' : <><Money v={pnl} signed /><span className="pf-table-sub">{pct((100 * pnl) / cost, 0)}</span></>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <RoundsTable rounds={rounds} />
      )}
    </>
  );
}

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const monthIndex = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();

/** Banked profit per day (UTC), a month at a time: green and red days, brighter for bigger moves. */
function PnlCalendar({ series, joined }: { series: ProfileData['pnl_series']; joined: string }) {
  // the series is a running total at the end of each day something was sold; a day's P&L is the step from the day before
  const daily = useMemo(() => {
    const m = new Map<string, number>();
    let prev = 0;
    for (const s of series) {
      const v = Number(s.pnl);
      m.set(s.d.slice(0, 10), v - prev);
      prev = v;
    }
    return m;
  }, [series]);
  const now = new Date();
  const [month, setMonth] = useState(monthIndex(now));
  const y = Math.floor(month / 12), mo = month % 12;
  const lead = (new Date(Date.UTC(y, mo, 1)).getUTCDay() + 6) % 7; // Monday first
  const count = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  const today = now.toISOString().slice(0, 10);
  const days = Array.from({ length: count }, (_, i) => {
    const key = `${y}-${String(mo + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`;
    return { n: i + 1, key, v: daily.get(key), future: key > today };
  });
  const moves = days.map((d) => d.v ?? 0);
  const max = Math.max(1, ...moves.map(Math.abs));
  const total = moves.reduce((t, v) => t + v, 0);
  const wins = moves.filter((v) => v > 0).length, losses = moves.filter((v) => v < 0).length;
  const label = new Date(Date.UTC(y, mo, 1)).toLocaleDateString('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });

  return (
    <>
      <div className="pf-card-head">
        <h2>PnL calendar</h2>
        <div className="pf-month">
          <button aria-label="Previous month" disabled={month <= monthIndex(new Date(joined))} onClick={() => setMonth(month - 1)}>‹</button>
          <span>{label}</span>
          <button aria-label="Next month" disabled={month >= monthIndex(now)} onClick={() => setMonth(month + 1)}>›</button>
        </div>
      </div>
      <div className="pf-cal" role="grid" aria-label={`Banked profit by day, ${label}`}>
        {WEEKDAYS.map((w, i) => <span key={i} className="pf-cal-wd" aria-hidden>{w}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} aria-hidden />)}
        {days.map((d) => (
          <div
            key={d.key}
            role="gridcell"
            className={`pf-day${d.future ? ' future' : ''}${d.key === today ? ' today' : ''}${d.v ? (d.v > 0 ? ' up' : ' down') : ''}`}
            style={d.v ? ({ '--a': Math.abs(d.v) / max } as React.CSSProperties) : undefined}
          >
            <span className="pf-day-n">{d.n}</span>
            {d.v ? <span className="pf-day-v num"><Money v={d.v} signed compact /></span> : null}
          </div>
        ))}
      </div>
      <div className="pf-cal-foot">
        <span className={`num ${tone(total) ?? ''}`}>{total ? <Money v={total} signed /> : <Money v={0} />}</span>
        <span className="num"><b className="up">{wins}W</b> / <b className="down">{losses}L</b></span>
      </div>
    </>
  );
}
