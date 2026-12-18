'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import ChainTabs, { useChain } from '../../../components/ChainTabs';
import CoinPic from '../../../components/CoinPic';
import { Money, MoneyProvider } from '../../../components/Money';
import RoundsTable, { type Round } from '../../../components/RoundsTable';
import NotConnected from '../../../components/NotConnected';
import { TICKER, age, date, pct, qty, signedSol, sol, tone, usd, type Chain, coinUrl } from '../../../lib/format';
import { exitUnits, readHolding, type Reading } from '../../../lib/holdings';
import { niceScale, smoothPath } from '../../../lib/chart';
import { supabase } from '../../../lib/supabase';
import { useLiveTrades } from '../../../lib/useLiveTrades';
import { readStreak } from '../../../lib/streak';
import { isCertified } from '../../../lib/camp';
import { certifiedAt } from '../../../lib/progress';
import { flexCardBlob } from '../../../lib/flexCard';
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
    url: (a: string) => coinUrl(chain, a),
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
      <ProfileView p={p} style={style} chains={!demo} />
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

function ProfileView({ p, style, chains }: { p: ProfileData; style: Style | null; chains: boolean }) {
  const s = p.stats;
  const realised = Number(p.realised_lamports);
  const coin = useCoin();
  // Certified Degen ring: from the account for real profiles; the sample profile borrows this browser's progress
  const [cert, setCert] = useState(false);
  useEffect(() => {
    if (location.search.includes('demo')) setCert(isCertified(readStreak().done));
    else void certifiedAt(p.handle).then((d) => setCert(Boolean(d)));
  }, [p.handle]);
  const values = useHoldingValues(p.holdings, coin.chain);
  const settled = p.holdings.every((h) => values[h.address] !== undefined);
  const unrealised = p.holdings.reduce((t, h) => (values[h.address] == null ? t : t + values[h.address]! - Number(h.cost_lamports)), 0);
  const total = useTween(settled ? realised + unrealised : 0);
  const banked = useTween(realised);
  const open = useTween(settled ? unrealised : 0);
  const avatar = safeImg(p.avatar_url);
  const banner = safeImg(p.banner_url);
  const [copied, setCopied] = useState(false);

  const share = async () => {
    await navigator.clipboard?.writeText(location.href).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const [flexing, setFlexing] = useState(false);
  const flex = async () => {
    setFlexing(true);
    try {
      const top = p.best[0];
      const blob = await flexCardBlob({
        handle: p.handle, total: coin.signed(realised + unrealised), positive: realised + unrealised >= 0,
        returnPct: s?.return_pct ?? null, winRate: s?.closed ? (100 * s.wins) / s.closed : null, closed: s?.closed ?? 0,
        best: top && top.return_pct != null ? { symbol: top.symbol ?? 'coin', pct: top.return_pct } : null, certified: cert,
      });
      const file = new File([blob], `trench-${p.handle}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] }).catch(() => {});
      else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }
    } finally { setFlexing(false); }
  };

  return (
    <div className="pf">
      <section className="pf-id">
        <div className="pf-cover" style={banner ? { backgroundImage: `url("${banner}")` } : undefined}>
          {!banner && <BannerArt seed={p.handle} />}
        </div>
        <div className="pf-id-body">
          <div className="pf-head">
            {avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className={`pf-avatar${cert ? ' certified' : ''}`} src={avatar} alt="" referrerPolicy="no-referrer" />
            ) : (
              <div className={`pf-avatar${cert ? ' certified' : ''}`} aria-hidden>{p.handle[0]!.toUpperCase()}</div>
            )}
            <div className="pf-name">
              <h1>{p.handle}</h1>
              <ul className="pf-chips">
                {s && <li className="pf-chip hot">Rank #{s.rank}</li>}
                <li className="pf-chip">Joined {new Date(p.joined_at).toLocaleDateString('en', { month: 'short', year: 'numeric' })}</li>
                {!p.is_public && <li className="pf-chip">Private</li>}
              </ul>
            </div>
            <span className="pf-actions">
              {p.is_me && <Link className="btn btn-glass btn-sm" href="/account/">Edit</Link>}
              <button className="btn btn-glass btn-sm" onClick={flex} disabled={flexing || !settled} title="Save a picture of these paper results to post">{flexing ? 'Making…' : 'Flex card'}</button>
              <button className="btn btn-glass btn-sm" onClick={share}><span key={String(copied)} className="swap-in">{copied ? 'Copied' : 'Share'}</span></button>
            </span>
          </div>
          {p.bio && <p className="pf-bio">{p.bio}</p>}
        </div>
      </section>

      <section className="pf-card pf-total-card">
        <div className="pf-card-head">
          <span className="pf-label">Total profit <span className="paper-tag">Paper</span></span>
          {chains && <ChainTabs />}
        </div>
        <span className={`pf-total-num num ${settled ? tone(total) ?? '' : ''}`}>{settled ? <Money v={total} signed /> : '…'}</span>
        <dl className="pf-split">
          <div><dt>Banked</dt><dd className={`num ${tone(realised) ?? ''}`}><Money v={banked} signed compact /></dd></div>
          <div><dt>In open coins</dt><dd className={`num ${settled ? tone(unrealised) ?? '' : ''}`}>{settled ? <Money v={open} signed compact /> : '…'}</dd></div>
          <div title="Leaderboard return on the paper money put in"><dt>Return</dt><dd className={`num ${tone(s?.return_pct) ?? ''}`}>{s ? pct(s.return_pct) : '–'}</dd></div>
        </dl>
      </section>

      <section className="pf-card pf-perf"><Performance s={s} rounds={p.rounds ?? []} /></section>
      <section className="pf-card pf-chart-card"><PnlChart series={p.pnl_series} joined={p.joined_at} /></section>
      <section className="pf-card pf-cal-card"><PnlCalendar series={p.pnl_series} joined={p.joined_at} /></section>
      <section className="pf-card pf-analysis"><Analysis p={p} style={style} /></section>
      <section className="pf-card pf-panel"><Panel p={p} style={style} values={values} /></section>
      <section className="pf-card pf-streak"><Streak days={p.activity} /></section>
    </div>
  );
}

/** Eases a number to its new value (a count-up on load, a glide on live updates) instead of jumping. */
function useTween(v: number, ms = 700) {
  const [x, setX] = useState(0);
  const at = useRef(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return void setX((at.current = v));
    const from = at.current, t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      at.current = from + (v - from) * (1 - (1 - k) ** 3);
      setX(at.current);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [v, ms]);
  return x;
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

const roundReturn = (r: Round) => {
  const spent = Number(r.spent_lamports);
  return spent ? (100 * (Number(r.received_lamports) - spent)) / spent : 0;
};
const BUCKETS = [
  { label: 'Over +200%', c: 'b5', hit: (x: number) => x > 200 },
  { label: '+50% to +200%', c: 'b4', hit: (x: number) => x > 50 && x <= 200 },
  { label: '0% to +50%', c: 'b3', hit: (x: number) => x >= 0 && x <= 50 },
  { label: '0% to −50%', c: 'b2', hit: (x: number) => x < 0 && x >= -50 },
  { label: 'Below −50%', c: 'b1', hit: (x: number) => x < -50 },
];

/** Win rate, the win/loss split, and how closed trades are spread across return ranges. */
function Performance({ s, rounds }: { s: ProfileData['stats']; rounds: Round[] }) {
  const rets = rounds.filter((r) => r.closed_at).map(roundReturn);
  const wins = s?.wins ?? 0, closed = s?.closed ?? 0, losses = closed - wins;
  return (
    <>
      <div className="pf-card-head">
        <h2>Performance</h2>
        <span className="muted pf-head-note" title="A trade within ±5% of what was put in is breakeven">{closed} closed trades</span>
      </div>
      <div className="pf-perf-top">
        <span className="pf-perf-rate num">{closed ? `${Math.round((100 * wins) / closed)}%` : '–'}</span>
        <span className="muted">win rate</span>
        <span className="pf-perf-wl num"><b className="up">{wins}W</b> / <b className="down">{losses}L</b></span>
      </div>
      <div className={`pf-wl-bar${closed ? '' : ' none'}`} aria-hidden>
        <i className="up" style={{ flexGrow: wins }} />
        <i className="down" style={{ flexGrow: losses }} />
      </div>
      <ul className="pf-buckets">
        {BUCKETS.map((b) => (
          <li key={b.label}><i className={b.c} /><span>{b.label}</span><b className="num">{rets.filter(b.hit).length}</b></li>
        ))}
      </ul>
    </>
  );
}

/** How they trade, as a list: what a trader checks to read someone's style. */
function Analysis({ p, style }: { p: ProfileData; style: Style | null }) {
  const coin = useCoin();
  const best = p.best[0], worst = p.worst[0];
  const trade = (c: Close, cls: string) => (
    <span className="pf-row-coin">
      <CoinPic chain={coin.chain} address={c.address} symbol={c.symbol ?? '?'} size={20} link />
      <a href={coin.url(c.address)} target="_blank" rel="noopener noreferrer">{name(c)}</a>
      <span className={`num ${cls}`}>{pct(c.return_pct, 0)}</span>
    </span>
  );
  const rows: [string, React.ReactNode, string?][] = [
    ['Trades', style ? <><span className="up">{style.buys}</span> / <span className="down">{style.sells}</span></> : '–', 'Buys / sells'],
    ['Volume', style ? <Money v={Number(style.volume_lamports)} /> : '–', 'Paper money moved in and out of coins'],
    ['Typical buy', style?.avg_buy_lamports ? <Money v={Number(style.avg_buy_lamports)} /> : '–'],
    ['Buys in at', usd(style?.avg_entry_mcap), 'Average market cap when they buy'],
    ['Holds for', style?.avg_hold_seconds != null ? age(style.avg_hold_seconds) : '–', 'Average time from buying a coin to selling all of it'],
    ['Best trade', best ? trade(best, 'up') : '–'],
    ['Worst trade', worst ? trade(worst, 'down') : '–'],
  ];
  return (
    <>
      <div className="pf-card-head"><h2>Analysis</h2><span className="muted pf-head-note">All time</span></div>
      <dl className="pf-rows">
        {rows.map(([k, v, hint]) => (
          <div key={k} title={hint}><dt>{k}</dt><dd className="num">{v}</dd></div>
        ))}
      </dl>
    </>
  );
}

const TABS = [
  { k: 'holding', label: 'Holding', short: 'Holding' },
  { k: 'history', label: 'Trade history', short: 'History' },
  { k: 'top', label: 'Top trades', short: 'Top' },
  { k: 'coins', label: 'Most traded', short: 'Coins' },
] as const;

/** Their coins, one tab at a time; the panel keeps its size and the list scrolls inside it. */
function Panel({ p, style, values }: { p: ProfileData; style: Style | null; values: Record<string, number | null | undefined> }) {
  const [tab, setTab] = useState<(typeof TABS)[number]['k']>(p.holdings.length ? 'holding' : 'history');
  return (
    <>
      <div className="pf-card-head">
        <div className="pf-seg pf-tabs" role="tablist" aria-label="Show">
          {TABS.map((t) => (
            <button key={t.k} role="tab" aria-selected={tab === t.k} onClick={() => setTab(t.k)} title={t.label}>
              <span className="lg">{t.label}</span><span className="sm">{t.short}</span>
              {t.k === 'holding' && <span className="pf-count">{p.holdings.length}</span>}
            </button>
          ))}
        </div>
      </div>
      <div key={tab} className="pf-panel-body swap-in" role="tabpanel">
        {tab === 'holding' && <Holdings holdings={p.holdings} values={values} />}
        {tab === 'history' && <RoundsTable rounds={p.rounds ?? []} />}
        {tab === 'top' && (
          <div className="pf-tt">
            <TradeList title="Biggest wins" rows={p.best} empty="No winning sells yet." />
            <TradeList title="Biggest losses" rows={p.worst} empty="No losing sells yet." />
          </div>
        )}
        {tab === 'coins' && <TopCoins coins={style?.top_coins} />}
      </div>
    </>
  );
}

function TradeList({ title, rows, empty }: { title: string; rows: Close[]; empty: string }) {
  const coin = useCoin();
  const max = Math.max(1, ...rows.map((r) => Math.abs(Number(r.realised_lamports))));
  return (
    <div>
      <h3 className="pf-sub-h">{title}</h3>
      {rows.length === 0 ? (
        <p className="pf-empty">{empty}</p>
      ) : (
        <ol className="pf-trades">
          {rows.map((r, i) => {
            const v = Number(r.realised_lamports);
            return (
              <li key={r.address}>
                <span className="pf-place num">{i + 1}</span>
                <CoinPic chain={coin.chain} address={r.address} symbol={r.symbol ?? '?'} size={30} link />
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
    </div>
  );
}

function TopCoins({ coins }: { coins: Style['top_coins'] }) {
  const coin = useCoin();
  if (!coins?.length) return <p className="pf-empty">Their most traded coins show here after a few trades.</p>;
  return (
    <table className="data pf-table">
      <thead><tr><th>Coin</th><th className="r">Trades</th><th className="r opt">Volume</th><th className="r" title="Profit banked on this coin">Banked</th></tr></thead>
      <tbody>
        {coins.map((c) => {
          const v = Number(c.realised_lamports);
          return (
            <tr key={c.address}>
              <td>
                <span className="pf-coin-cell">
                  <CoinPic chain={coin.chain} address={c.address} symbol={c.symbol ?? '?'} link />
                  <a href={coin.url(c.address)} target="_blank" rel="noopener noreferrer">{name(c)}</a>
                </span>
              </td>
              <td className="r num">{c.trades}</td>
              <td className="r num opt"><Money v={Number(c.volume_lamports)} /></td>
              <td className={`r num ${tone(v) ?? ''}`}>{v ? <Money v={v} signed /> : '–'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Holdings({ holdings, values }: { holdings: Holding[]; values: Record<string, number | null | undefined> }) {
  const coin = useCoin();
  if (holdings.length === 0) return <p className="pf-empty">Not holding any coins right now.</p>;
  return (
    <table className="data pf-table">
      <thead><tr><th>Coin</th><th className="r opt">Paid</th><th className="r" title="What selling all of it would return now">Worth now</th><th className="r">Profit</th></tr></thead>
      <tbody>
        {holdings.map((h) => {
          const v = values[h.address];
          const cost = Number(h.cost_lamports);
          const pnl = v == null ? null : v - cost;
          return (
            <tr key={h.address}>
              <td>
                <span className="pf-coin-cell">
                  <CoinPic chain={coin.chain} address={h.address} symbol={h.symbol ?? '?'} link />
                  <span>
                    <a href={coin.url(h.address)} target="_blank" rel="noopener noreferrer">{name(h)}</a>
                    <span className="muted">{qty(Number(h.qty_atoms) / 10 ** (h.decimals ?? 6))} held · {age((Date.now() - new Date(h.opened_at).getTime()) / 1000)}</span>
                  </span>
                </span>
              </td>
              <td className="r num opt"><Money v={cost} /></td>
              <td className="r num">{v === undefined ? '…' : v === null ? '–' : <Money v={v} />}</td>
              <td className={`r num ${tone(pnl) ?? ''}`}>
                {pnl == null ? '–' : <><Money v={pnl} signed /><span className="pf-table-sub">{pct((100 * pnl) / cost, 0)}</span></>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const monthIndex = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();

/** One month of banked profit per day (UTC). Always 6 rows, so switching months never changes the card's size. */
function monthView(daily: Map<string, number>, month: number) {
  const y = Math.floor(month / 12), mo = month % 12;
  const lead = (new Date(Date.UTC(y, mo, 1)).getUTCDay() + 6) % 7; // Monday first
  const count = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  const today = new Date().toISOString().slice(0, 10);
  const days = Array.from({ length: count }, (_, i) => {
    const key = `${y}-${String(mo + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`;
    return { n: i + 1, key, v: daily.get(key) ?? 0, future: key > today, today: key === today };
  });
  const up = days.filter((d) => d.v > 0), down = days.filter((d) => d.v < 0);
  let run = 0, best = 0;
  for (const d of days) if (!d.future) { run = d.v > 0 ? run + 1 : 0; best = Math.max(best, run); }
  return {
    lead, days, best, current: run,
    max: Math.max(1, ...days.map((d) => Math.abs(d.v))),
    upN: up.length, upSum: up.reduce((t, d) => t + d.v, 0),
    downN: down.length, downSum: down.reduce((t, d) => t + d.v, 0),
    label: new Date(Date.UTC(y, mo, 1)).toLocaleDateString('en', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
  };
}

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
  const [month, setMonth] = useState(monthIndex(new Date()));
  const m = monthView(daily, month);
  const dlg = useRef<HTMLDialogElement>(null);
  const nav = (
    <div className="pf-month">
      <button aria-label="Previous month" disabled={month <= monthIndex(new Date(joined))} onClick={() => setMonth(month - 1)}>‹</button>
      <span key={month} className="swap-in">{m.label}</span>
      <button aria-label="Next month" disabled={month >= monthIndex(new Date())} onClick={() => setMonth(month + 1)}>›</button>
    </div>
  );
  const summary = (
    <div className="pf-cal-sum">
      <div className="pf-cal-line">
        <span className={`pf-cal-total num ${tone(m.upSum + m.downSum) ?? ''}`}><Money v={m.upSum + m.downSum} signed /></span>
        <span className="pf-cal-split num">
          <span className="up" title="Green days and what they banked">{m.upN} / <Money v={m.upSum} signed compact /></span>
          <span className="down" title="Red days and what they lost">{m.downN} / <Money v={m.downSum} signed compact /></span>
        </span>
      </div>
      <div className={`pf-wl-bar${m.upN + m.downN ? '' : ' none'}`} aria-hidden>
        <i className="up" style={{ flexGrow: m.upSum }} />
        <i className="down" style={{ flexGrow: -m.downSum }} />
      </div>
    </div>
  );
  return (
    <>
      <div className="pf-card-head">
        <h2>PnL calendar</h2>
        <div className="pf-cal-tools">{nav}</div>
      </div>
      {summary}
      <div className="pf-cal-box"><CalGrid key={month} m={m} /></div>
      <button className="pf-icon-btn pf-cal-open" aria-label="Open the calendar full size" title="Full size" onClick={() => dlg.current?.showModal()}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
      </button>
      <dialog ref={dlg} className="pf-dialog" onClick={(e) => e.target === dlg.current && dlg.current.close()}>
        <div className="pf-dialog-in">
          <div className="pf-card-head">
            <h2>PnL calendar <span className="muted pf-head-note">UTC</span></h2>
            <div className="pf-cal-tools">
              {nav}
              <button className="pf-icon-btn" aria-label="Close" onClick={() => dlg.current?.close()}>✕</button>
            </div>
          </div>
          {summary}
          <CalGrid key={month} m={m} big />
          <p className="pf-cal-foot muted">
            Current winning streak <b className="num">{m.current}d</b> · Best this month <b className="num">{m.best}d</b>
          </p>
        </div>
      </dialog>
    </>
  );
}

function CalGrid({ m, big = false }: { m: ReturnType<typeof monthView>; big?: boolean }) {
  return (
    <div className={`pf-cal swap-in${big ? ' big' : ''}`} role="grid" aria-label={`Banked profit by day, ${m.label}`}>
      {WEEKDAYS.map((w, i) => <span key={i} className="pf-cal-wd" aria-hidden>{w}</span>)}
      {Array.from({ length: 42 }, (_, i) => {
        const d = m.days[i - m.lead];
        if (!d) return <span key={i} className="pf-day blank" aria-hidden />;
        return (
          <div
            key={i}
            role="gridcell"
            className={`pf-day${d.future ? ' future' : ''}${d.today ? ' today' : ''}${d.v ? (d.v > 0 ? ' up' : ' down') : ''}`}
            style={d.v ? ({ '--a': Math.abs(d.v) / m.max } as React.CSSProperties) : undefined}
          >
            <span className="pf-day-n">{d.n}</span>
            {d.v ? <span className="pf-day-v num"><Money v={d.v} signed compact={big} tiny={!big} /></span> : null}
          </div>
        );
      })}
    </div>
  );
}

/** Days they traded over the last weeks, with their streaks; hovering a day names it in the line underneath. */
function Streak({ days }: { days: ProfileData['activity'] }) {
  // one month at a time, like the PnL calendar: each day coloured by how many trades it had
  const counts = new Map(days.map((d) => [d.d.slice(0, 10), d.n]));
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const now = today.toISOString().slice(0, 7);
  const first = days.reduce((m, d) => (d.d < m ? d.d : m), today.toISOString()).slice(0, 7);
  const [month, setMonth] = useState(now);
  const [hover, setHover] = useState<{ key: string; n: number } | null>(null);
  const shift = (by: number) => {
    const d = new Date(`${month}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + by);
    setMonth(d.toISOString().slice(0, 7));
    setHover(null);
  };
  const start = new Date(`${month}-01T00:00:00Z`);
  const lead = (start.getUTCDay() + 6) % 7; // Monday first
  const len = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  const cells = Array.from({ length: 42 }, (_, i) => {
    const n = i - lead + 1;
    if (n < 1 || n > len) return null;
    const key = `${month}-${String(n).padStart(2, '0')}`;
    return { key, day: n, n: counts.get(key) ?? 0, future: key > today.toISOString().slice(0, 10) };
  });
  // streaks run across months, from every day on record up to today
  let best = 0, run = 0, current = 0;
  const d = new Date(`${first}-01T00:00:00Z`);
  for (; d <= today; d.setUTCDate(d.getUTCDate() + 1)) {
    const on = (counts.get(d.toISOString().slice(0, 10)) ?? 0) > 0;
    run = on ? run + 1 : 0;
    best = Math.max(best, run);
    if (on || d.getTime() !== today.getTime()) current = run; // today can still be empty without breaking it
  }
  const trades = cells.reduce((t, c) => t + (c?.n ?? 0), 0);
  const level = (n: number) => (n === 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : n < 10 ? 3 : 4);
  const label = start.toLocaleDateString('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return (
    <>
      <div className="pf-card-head">
        <h2><span className="pf-fire" aria-hidden>🔥</span> Trading streak</h2>
        <div className="pf-month">
          <button aria-label="Previous month" disabled={month <= first} onClick={() => shift(-1)}>‹</button>
          <span key={month} className="swap-in">{label}</span>
          <button aria-label="Next month" disabled={month >= now} onClick={() => shift(1)}>›</button>
        </div>
      </div>
      <div className="pf-streak-body">
        <div className="pf-heat-box">
          <div key={month} className="pf-heat swap-in" onMouseLeave={() => setHover(null)}>
            {cells.map((c, i) =>
              c ? (
                <i key={c.key} className={`${c.future ? 'future' : `l${level(c.n)}`}${hover?.key === c.key ? ' on' : ''}`} onMouseEnter={() => !c.future && setHover(c)}>{c.day}</i>
              ) : (
                <i key={i} className="blank" />
              ),
            )}
          </div>
        </div>
        <div className="pf-streak-side">
          <dl className="pf-streak-stats">
            <div><dt>Current</dt><dd className="num">{current}d</dd></div>
            <div><dt>Best</dt><dd className="num">{best}d</dd></div>
            <div><dt>Trades</dt><dd key={month} className="num swap-in">{trades}</dd></div>
          </dl>
          <p className="pf-heat-line">
            {hover ? (
              <span key={hover.key} className="swap-in">
                {new Date(hover.key).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })}: <b className="num">{hover.n} trade{hover.n === 1 ? '' : 's'}</b>
              </span>
            ) : (
              <span className="pf-legend muted">Fewer <i className="l0" /><i className="l1" /><i className="l2" /><i className="l3" /><i className="l4" /> More</span>
            )}
          </p>
        </div>
      </div>
    </>
  );
}

const RANGES = [{ k: '7D', days: 7 }, { k: '30D', days: 30 }, { k: 'All', days: 0 }] as const;
const DAY = 86_400_000;
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);

function PnlChart({ series, joined }: { series: ProfileData['pnl_series']; joined: string }) {
  const coin = useCoin();
  const id = useId();
  const [range, setRange] = useState<(typeof RANGES)[number]['k']>('All');
  const [hover, setHover] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e!.contentRect.width, h: e!.contentRect.height }));
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, []);

  // banked total at the end of each day in the range (the series only has days something was sold)
  const pts = useMemo(() => {
    const end = Math.floor(Date.now() / DAY) * DAY;
    const want = RANGES.find((r) => r.k === range)!.days;
    const first = Math.floor(new Date(joined).getTime() / DAY) * DAY;
    const start = want ? end - (want - 1) * DAY : Math.min(first, end - DAY);
    const steps = series.map((q) => ({ d: q.d.slice(0, 10), v: Number(q.pnl) }));
    const out: { t: number; v: number }[] = [];
    let j = 0, v = 0;
    for (let t = start; t <= end; t += DAY) {
      const k = dayKey(t);
      while (j < steps.length && steps[j]!.d <= k) v = steps[j++]!.v;
      out.push({ t, v });
    }
    return out;
  }, [series, joined, range]);

  const AX = 58, TOP = 10, BOT = 22; // room for the value axis (right) and day labels (bottom)
  const W = Math.max(0, size.w - AX), H = Math.max(0, size.h - TOP - BOT);
  const vs = pts.map((q) => q.v);
  const sc = niceScale(Math.min(0, ...vs), Math.max(0, ...vs) || 1e9, 5); // nothing banked yet: a 0 to 1 SOL axis, not fractions of a lamport
  const x = (i: number) => (pts.length > 1 ? (i / (pts.length - 1)) * W : W / 2);
  const y = (v: number) => TOP + (1 - (v - sc.lo) / (sc.hi - sc.lo)) * H;
  const xy = pts.map((q, i) => ({ x: x(i), y: y(q.v) }));
  const line = smoothPath(xy);
  const ticks: number[] = [];
  for (let v = sc.lo; v <= sc.hi + sc.step / 2; v += sc.step) ticks.push(v);
  const last = pts[pts.length - 1]!.v;
  const change = last - pts[0]!.v;
  const color = last >= 0 ? 'var(--up)' : 'var(--down)';
  const short = range === '7D';
  const labelAt = new Set(short ? pts.map((_, i) => i) : [0, 1, 2, 3, 4].map((k) => Math.round((k / 4) * (pts.length - 1))));
  const fmt = (t: number) => new Date(t).toLocaleDateString('en', short ? { weekday: 'short', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const h = hover == null ? null : pts[hover]!;
  const pick = (e: React.PointerEvent) => {
    const px = e.clientX - wrap.current!.getBoundingClientRect().left;
    setHover(Math.max(0, Math.min(pts.length - 1, Math.round((px / (W || 1)) * (pts.length - 1)))));
  };

  return (
    <>
      <div className="pf-card-head">
        <div>
          <h2>Banked profit</h2>
          <p className="pf-sub-line">
            <span className={`num ${tone(change) ?? ''}`}><Money v={change} signed /></span>{' '}
            {range === 'All' ? 'since joining' : `in the last ${short ? '7 days' : '30 days'}`}
          </p>
        </div>
        <div className="pf-seg" role="tablist" aria-label="Time range">
          {RANGES.map((r) => (
            <button key={r.k} role="tab" aria-selected={range === r.k} onClick={() => { setRange(r.k); setHover(null); }}>{r.k}</button>
          ))}
        </div>
      </div>
      <div className="pf-chart-wrap" ref={wrap} onPointerMove={pick} onPointerLeave={() => setHover(null)}>
        {size.w > 0 && (
          <svg className="pf-chart" width={size.w} height={size.h} role="img" aria-label={`Banked profit: ${coin.signed(last)}`}>
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={color} stopOpacity="0.28" />
                <stop offset="1" stopColor={color} stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((v) => <line key={v} className={v === 0 ? 'pf-zero' : 'pf-gridline'} x1="0" x2={W} y1={y(v)} y2={y(v)} />)}
            <g className="pf-grow">
            <g key={range} className="swap-in">
            {h && <line className="pf-guide" x1={x(hover!)} x2={x(hover!)} y1={TOP} y2={TOP + H} />}
            <path d={`${line}L${W},${TOP + H}L0,${TOP + H}Z`} fill={`url(#${id})`} />
            <path className="pf-line" d={line} fill="none" stroke={color} />
            {pts.length <= 31 && xy.map((p, i) => <circle key={i} className="pf-dot" cx={p.x} cy={p.y} r={3.5} stroke={color} />)}
            </g>
            </g>
            {h && <circle className="pf-dot-on" cx={x(hover!)} cy={y(h.v)} r={6} fill={color} />}
          </svg>
        )}
        {ticks.map((v) => (
          <span key={`${range}${v}`} className="pf-axis num swap-in" style={{ top: y(v) }}><Money v={v} compact /></span>
        ))}
        {pts.map((q, i) => labelAt.has(i) && (
          <span key={`${range}${q.t}`} className="pf-xlab swap-in" style={{ left: x(i) }}>{fmt(q.t)}</span>
        ))}
        {h && (
          <div className="pf-tip" style={{ left: Math.min(Math.max(x(hover!), 90), W - 90), top: Math.max(TOP, y(h.v) - 92) }}>
            <span className="muted">{new Date(h.t).toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
            <b className={`num ${tone(h.v) ?? ''}`}><Money v={h.v} signed /></b>
            <span className="pf-tip-row"><span className="muted">That day</span><span className={`num ${tone(h.v - (pts[hover! - 1]?.v ?? h.v)) ?? ''}`}><Money v={h.v - (pts[hover! - 1]?.v ?? h.v)} signed /></span></span>
          </div>
        )}
        {series.length === 0 && <p className="pf-chart-empty">The line starts moving with the first coin sold.</p>}
      </div>
    </>
  );
}
