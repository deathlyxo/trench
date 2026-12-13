'use client';
import { useEffect, useState } from 'react';
import { PLATFORM_FEE_BPS, swapOut } from '../../../supabase/functions/_shared/fill.ts';
import { marketFromDexScreener, type Market } from '../../../supabase/functions/_shared/market.ts';
import { age, pct, qty, tone, usd } from '../lib/format';

const PAPER_SOL = 0.5;
type Row = Market & { mint: string };

/** Newly listed Solana tokens from DexScreener's free API, with what a 0.5 paper SOL buy would get right now. */
async function loadLaunches(): Promise<Row[]> {
  const profiles = await fetch('https://api.dexscreener.com/token-profiles/latest/v1').then((r) => r.json());
  const mints: string[] = (Array.isArray(profiles) ? profiles : [])
    .filter((p: { chainId?: string }) => p.chainId === 'solana')
    .map((p: { tokenAddress: string }) => p.tokenAddress)
    .filter((a: unknown) => typeof a === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a))
    .slice(0, 30);
  if (!mints.length) return [];
  const pairs = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${mints.join(',')}`).then((r) => r.json());
  return mints
    .map((mint) => {
      const m = marketFromDexScreener(pairs, mint);
      return m && { ...m, mint };
    })
    .filter((m): m is Row => Boolean(m))
    .sort((a, b) => (a.context.age_s ?? Infinity) - (b.context.age_s ?? Infinity))
    .slice(0, 7);
}

export default function LiveLaunches() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const tick = () =>
      loadLaunches()
        .then((r) => live && (setRows(r), setFailed(false)))
        .catch(() => live && setFailed(true));
    void tick();
    const id = setInterval(() => !document.hidden && void tick(), 20_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);

  const net = PAPER_SOL * (1 - Number(PLATFORM_FEE_BPS) / 10_000);

  return (
    <section className="feed paper" aria-labelledby="feed-title">
      <div className="feed-head">
        <h2 id="feed-title">Just listed on Solana</h2>
        <span className="paper-tag">PAPER</span>
      </div>
      <ul className="feed-list" aria-live="polite">
        <li className="feed-row feed-cols" aria-hidden>
          <span>Token</span>
          <span>Market cap</span>
          <span className="age">Age</span>
          <span className="buys">◎{PAPER_SOL} buys</span>
        </li>
        {rows === null && !failed && <li className="feed-row muted">Loading live launches…</li>}
        {failed && <li className="feed-row muted">Couldn't reach DexScreener. Retrying shortly.</li>}
        {rows?.length === 0 && <li className="feed-row muted">No new listings with a SOL pool right now.</li>}
        {rows?.map((r) => (
          <li className="feed-row" key={r.mint}>
            <a href={`https://dexscreener.com/solana/${r.mint}`} target="_blank" rel="noopener noreferrer">
              <span className="sym">{r.symbol || '???'}</span>
              <span className="name">{r.name}</span>
            </a>
            <span className="num">
              {usd(r.context.mcap_usd)}{' '}
              <span className={tone(r.context.chg_h1_pct)} title="Change in the last hour">
                {pct(r.context.chg_h1_pct, 0)}
              </span>
            </span>
            <span className="num age">{age(r.context.age_s)}</span>
            <span className="num buys">{qty(swapOut({ ...r.pool, decimals: 6 }, 'buy', net, 0))}</span>
          </li>
        ))}
      </ul>
      <p className="feed-foot">
        Real prices, refreshed every 20 seconds. These are not picks: most new tokens go to zero within a day.
      </p>
    </section>
  );
}
