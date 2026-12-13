'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useMemo, useState } from 'react';
import CoinIcon from '../../../components/CoinIcon';
import NotConnected from '../../../components/NotConnected';
import { date, pct, qty, signedSol, sol, tone, usd } from '../../../lib/format';
import { supabase } from '../../../lib/supabase';
import { DEMO } from './demo';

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
};

const safeImg = (u: string | null) => (u?.startsWith('https://') ? u : null);

export default function Profile() {
  const params = useSearchParams();
  const handle = params.get('h') ?? '';
  // shortcut: ?demo shows sample data in local development, so the page can be reviewed before anyone trades
  const demo = process.env.NODE_ENV === 'development' && params.has('demo');
  const [p, setP] = useState<ProfileData | null | undefined>(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    if (demo) return setP(DEMO); // after mount: the sample's dates are relative to now
    if (!supabase || !handle) return;
    supabase.rpc('public_profile', { p_handle: handle }).then(({ data, error }) => {
      if (error) setError(error.message);
      else setP(data as ProfileData | null);
    });
  }, [handle, demo]);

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
  return <ProfileView p={p} />;
}

function ProfileView({ p }: { p: ProfileData }) {
  const s = p.stats;
  const realised = Number(p.realised_lamports);
  const soldCost = Number(p.sold_cost_lamports);
  const avatar = safeImg(p.avatar_url);
  const banner = safeImg(p.banner_url);
  const [tab, setTab] = useState<'holding' | 'history'>(p.holdings.length ? 'holding' : 'history');

  return (
    <div className="pf">
      <header className="pf-hero">
        <div className="pf-banner" style={banner ? { backgroundImage: `url("${banner}")` } : undefined}>
          {!banner && <BannerArt seed={p.handle} />}
        </div>
        <div className="pf-id">
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="pf-avatar" src={avatar} alt="" referrerPolicy="no-referrer" />
          ) : (
            <div className="pf-avatar" aria-hidden>{p.handle[0]!.toUpperCase()}</div>
          )}
          <div className="pf-name">
            <h1>{p.handle}</h1>
            <p className="muted">
              Trading since {new Date(p.joined_at).toLocaleDateString('en', { month: 'long', year: 'numeric' })}
              {s && <> · <span className="pf-rank">Rank #{s.rank}</span></>}
              {!p.is_public && ' · Private: only you can see this'}
            </p>
          </div>
          {p.is_me && <Link className="btn btn-glass btn-sm pf-edit" href="/account/">Edit profile</Link>}
        </div>
        {p.bio && <p className="pf-bio">{p.bio}</p>}
      </header>

      <dl className="pf-score">
        <Score label="Profit from sold coins" value={signedSol(realised)} sub={soldCost ? pct((100 * realised) / soldCost) + ' on what was sold' : 'Nothing sold yet'} t={tone(realised)} />
        <Score label="Win rate" value={s?.closed ? `${Math.round((100 * s.wins) / s.closed)}%` : '–'} sub={s?.closed ? `${s.wins} of ${s.closed} sold coins made money` : 'Needs a sold coin'} />
        <Score label="Leaderboard" value={s ? `#${s.rank}` : '–'} sub={s ? `${pct(s.return_pct)} return on paper SOL` : 'Ranked after the first trade'} t={tone(s?.return_pct)} />
        <Score label="Trades" value={String(s?.trades ?? 0)} sub={`${p.holdings.length} coin${p.holdings.length === 1 ? '' : 's'} held now`} />
      </dl>

      <div className="pf-grid">
        <div className="pf-main">
          <section className="pf-card">
            <PnlChart series={p.pnl_series} joined={p.joined_at} />
          </section>

          <section className="pf-wl">
            <Closes title="Biggest wins" kind="win" rows={p.best} empty="No winning sells yet." />
            <Closes title="Biggest losses" kind="loss" rows={p.worst} empty="No losing sells yet. That won't last." />
          </section>

          <section className="pf-card">
            <div className="tabs pf-tabs" role="tablist">
              <button className="tab" role="tab" aria-selected={tab === 'holding'} onClick={() => setTab('holding')}>
                Holding now <span className="muted">{p.holdings.length}</span>
              </button>
              <button className="tab" role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}>
                Trade history
              </button>
            </div>
            {tab === 'holding' ? <Holdings rows={p.holdings} /> : <History rows={p.trades} />}
          </section>
        </div>

        <aside className="pf-side">
          <section className="pf-card">
            <Activity days={p.activity} />
          </section>
          <section className="pf-card pf-guide">
            <h2>Reading a profile</h2>
            <dl>
              <dt>Profit from sold coins</dt>
              <dd>What this trader made or lost on coins they sold. Coins still held don't count until they're sold.</dd>
              <dt>Win rate</dt>
              <dd>The share of sold coins that made money. A high win rate with tiny wins can still lose overall.</dd>
              <dt>Paper SOL</dt>
              <dd>Practice money. Every trade uses real prices, but nobody's real money is at risk.</dd>
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
}

function Score({ label, value, sub, t }: { label: string; value: string; sub: string; t?: string }) {
  return (
    <div className="pf-stat">
      <dt>{label}</dt>
      <dd className={`num ${t ?? ''}`}>{value}</dd>
      <dd className="pf-sub">{sub}</dd>
    </div>
  );
}

/** Default banner: a dark sky with a row of candles drawn from the handle, so every trader's is their own. */
function BannerArt({ seed }: { seed: string }) {
  const candles = useMemo(() => {
    let h = 2166136261;
    for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) / 2 ** 32);
    let level = 60;
    return Array.from({ length: 34 }, (_, i) => {
      const move = (rnd() - 0.46) * 24;
      const open = level;
      level = Math.min(90, Math.max(12, level + move));
      return { x: 12 + i * 29, open, close: level, wick: 3 + rnd() * 8 };
    });
  }, [seed]);
  return (
    <svg className="pf-banner-art" viewBox="0 0 1000 100" preserveAspectRatio="xMidYMax slice" aria-hidden>
      {candles.map((c, i) => {
        const top = Math.min(c.open, c.close);
        const body = Math.max(2, Math.abs(c.close - c.open));
        const up = c.close <= c.open; // y grows downward
        return (
          <g key={i} className={up ? 'up' : 'down'}>
            <line x1={c.x + 6} x2={c.x + 6} y1={top - c.wick} y2={top + body + c.wick} />
            <rect x={c.x} y={top} width={12} height={body} rx={1.5} />
          </g>
        );
      })}
    </svg>
  );
}

const RANGES = [{ k: '7D', days: 7 }, { k: '30D', days: 30 }, { k: 'All', days: 0 }] as const;

function PnlChart({ series, joined }: { series: ProfileData['pnl_series']; joined: string }) {
  const id = useId();
  const [range, setRange] = useState<(typeof RANGES)[number]['k']>('All');
  const pts = useMemo(() => {
    const all = [{ t: new Date(joined).getTime(), v: 0 }, ...series.map((s) => ({ t: new Date(s.d).getTime() + 86_399_000, v: Number(s.pnl) }))];
    all.push({ t: Date.now(), v: all[all.length - 1]!.v }); // carry the latest total to today
    const days = RANGES.find((r) => r.k === range)!.days;
    if (!days) return all;
    const from = Date.now() - days * 86_400_000;
    const before = [...all].reverse().find((p) => p.t <= from);
    return [{ t: from, v: before?.v ?? 0 }, ...all.filter((p) => p.t > from)];
  }, [series, joined, range]);

  const W = 720, H = 220, pad = 8;
  const t0 = pts[0]!.t, t1 = pts[pts.length - 1]!.t;
  const vs = pts.map((p) => p.v);
  const lo = Math.min(0, ...vs), hi = Math.max(0, ...vs);
  const span = hi - lo || 1;
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W;
  const y = (v: number) => pad + (1 - (v - lo) / span) * (H - pad * 2);
  // a step line: P&L only changes when something is sold
  let d = `M${x(pts[0]!.t).toFixed(1)},${y(pts[0]!.v).toFixed(1)}`;
  for (const p of pts.slice(1)) d += `H${x(p.t).toFixed(1)}V${y(p.v).toFixed(1)}`;
  const last = pts[pts.length - 1]!.v;
  const change = last - pts[0]!.v;
  const color = last >= 0 ? 'var(--up)' : 'var(--down)';

  return (
    <>
      <div className="pf-chart-head">
        <div>
          <h2>Profit over time</h2>
          <p className={`pf-total num ${tone(last) ?? ''}`}>{signedSol(last)}</p>
          <p className="muted pf-change">
            <span className={tone(change)}>{signedSol(change)}</span> {range === 'All' ? 'since joining' : `in the last ${range === '7D' ? '7 days' : '30 days'}`}
          </p>
        </div>
        <div className="tabs pf-range" role="tablist" aria-label="Time range">
          {RANGES.map((r) => (
            <button key={r.k} className="tab" role="tab" aria-selected={range === r.k} onClick={() => setRange(r.k)}>{r.k}</button>
          ))}
        </div>
      </div>
      <svg className="pf-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
        aria-label={`Profit from sold coins: ${signedSol(last)}`}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.28" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line className="pf-zero" x1="0" x2={W} y1={y(0)} y2={y(0)} />
        <path d={`${d}V${y(lo)}H0Z`} fill={`url(#${id})`} />
        <path d={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      {series.length === 0 && <p className="muted pf-chart-empty">The line moves when a coin is sold. Nothing sold yet.</p>}
    </>
  );
}

function Closes({ title, kind, rows, empty }: { title: string; kind: 'win' | 'loss'; rows: Close[]; empty: string }) {
  return (
    <div className={`pf-card pf-closes ${kind}`}>
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ol>
          {rows.map((r) => (
            <li key={r.address}>
              <CoinIcon coin={{ icon: null, symbol: r.symbol ?? '?' }} size={36} />
              <span className="pf-coin">
                <a href={`https://dexscreener.com/solana/${r.address}`} target="_blank" rel="noopener noreferrer">{r.symbol ?? r.address.slice(0, 6)}</a>
                <span className="muted">Sold {new Date(r.sold_at).toLocaleDateString('en', { month: 'short', day: 'numeric' })}</span>
              </span>
              <span className="pf-amt">
                <b className={`num ${tone(Number(r.realised_lamports)) ?? ''}`}>{signedSol(Number(r.realised_lamports))}</b>
                <span className={`num ${tone(r.return_pct) ?? ''}`}>{pct(r.return_pct, 0)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Holdings({ rows }: { rows: Holding[] }) {
  if (!rows.length) return <p className="muted pf-tab-empty">Not holding any coins right now.</p>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>Coin</th><th className="r">Amount</th><th className="r">Paid</th><th className="r">Bought</th></tr></thead>
        <tbody>
          {rows.map((h) => (
            <tr key={h.address}>
              <td>
                <a href={`https://dexscreener.com/solana/${h.address}`} target="_blank" rel="noopener noreferrer">{h.symbol ?? h.address.slice(0, 6)}</a>
              </td>
              <td className="r num">{qty(Number(h.qty_atoms) / 10 ** (h.decimals ?? 6))}</td>
              <td className="r num">{sol(Number(h.cost_lamports))}</td>
              <td className="r muted">{date(h.opened_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function History({ rows }: { rows: Trade[] }) {
  if (!rows.length) return <p className="muted pf-tab-empty">No trades yet.</p>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>When</th><th>Side</th><th>Coin</th><th className="r">Amount</th><th className="r">SOL</th><th className="r">Market cap then</th></tr></thead>
        <tbody>
          {rows.map((t, i) => (
            <tr key={i}>
              <td className="muted">{date(t.created_at)}</td>
              <td className={t.side === 'buy' ? 'up' : 'down'}>{t.side === 'buy' ? 'Buy' : 'Sell'}</td>
              <td>
                <a href={`https://dexscreener.com/solana/${t.address}`} target="_blank" rel="noopener noreferrer">{t.symbol ?? t.address.slice(0, 6)}</a>
              </td>
              <td className="r num">{qty(Math.abs(Number(t.qty_atoms)) / 10 ** (t.decimals ?? 6))}</td>
              <td className={`r num ${tone(Number(t.cash_lamports)) ?? ''}`}>{signedSol(Number(t.cash_lamports))}</td>
              <td className="r num">{usd(t.mcap_usd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 26 weeks of days, Monday at the top; brighter means more trades that day (UTC). */
function Activity({ days }: { days: ProfileData['activity'] }) {
  const counts = new Map(days.map((d) => [d.d, d.n]));
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const end = new Date(today);
  end.setUTCDate(end.getUTCDate() + ((7 - ((end.getUTCDay() + 6) % 7) - 1) % 7)); // the Sunday ending this week
  const cells: { key: string; n: number; future: boolean }[] = [];
  for (let i = 26 * 7 - 1; i >= 0; i--) {
    const d = new Date(end);
    d.setUTCDate(end.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    cells.push({ key, n: counts.get(key) ?? 0, future: d > today });
  }
  const traded = days.length;
  const level = (n: number) => (n === 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : n < 10 ? 3 : 4);
  return (
    <>
      <h2>Days traded</h2>
      <p className="muted pf-act-sum">{traded} of the last 182 days</p>
      <div className="pf-act" role="img" aria-label={`Traded on ${traded} of the last 182 days`}>
        {cells.map((c) => (
          <i key={c.key} className={c.future ? 'future' : `l${level(c.n)}`} title={c.future ? undefined : `${c.key}: ${c.n} trade${c.n === 1 ? '' : 's'}`} />
        ))}
      </div>
      <div className="pf-act-key muted" aria-hidden>
        Less <i className="l0" /><i className="l1" /><i className="l2" /><i className="l3" /><i className="l4" /> More
      </div>
    </>
  );
}
