'use client';
import { useEffect, useState } from 'react';
import { PLATFORM_FEE_BPS, swapOut } from '../../../supabase/functions/_shared/fill.ts';
import { marketFromDexScreener } from '../../../supabase/functions/_shared/market.ts';
import { age, pct, qty, tone, usd } from '../lib/format';
import { coinsFromPairs, latestMints, pairsFor, type Coin } from '../lib/market';
import CoinIcon from './CoinIcon';

const PAPER_SOL = 0.5;
type Row = Coin & { buys: number };

/** Newly listed Solana tokens, with what a 0.5 paper SOL buy would get right now. */
async function loadLaunches(): Promise<Row[]> {
  const { mints, pairs } = await pairsFor(await latestMints());
  const net = PAPER_SOL * (1 - Number(PLATFORM_FEE_BPS) / 10_000);
  return coinsFromPairs(pairs, mints)
    .flatMap((c) => {
      const m = marketFromDexScreener(pairs, c.mint);
      return m ? [{ ...c, buys: swapOut({ ...m.pool, decimals: 6 }, 'buy', net, 0) }] : [];
    })
    .sort((a, b) => (a.ageS ?? Infinity) - (b.ageS ?? Infinity))
    .slice(0, 8);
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

  if (failed) return <p className="muted">Couldn't reach DexScreener. Retrying shortly.</p>;
  if (rows === null) return <div className="launch-grid">{Array.from({ length: 8 }, (_, i) => <div key={i} className="launch skeleton" />)}</div>;
  if (!rows.length) return <p className="muted">No new listings with a SOL pool right now.</p>;

  return (
    <ul className="launch-grid" aria-live="polite">
      {rows.map((r) => (
        <li key={r.mint}>
          <a className="launch" href={`https://gmgn.ai/sol/token/${r.mint}`} target="_blank" rel="noopener noreferrer">
            <CoinIcon coin={r} size={48} />
            <span className="launch-id">
              <b>{r.symbol || '???'}</b>
              <span>{r.name}</span>
            </span>
            <span className="launch-age num">{age(r.ageS)}</span>
            <span className="launch-stats">
              <span>
                MC <b className="num">{usd(r.mcap)}</b>
              </span>
              <span className={`num ${tone(r.chg.h1) ?? ''}`}>{pct(r.chg.h1, 0)} 1h</span>
            </span>
            <span className="launch-paper num">◎{PAPER_SOL} buys {qty(r.buys)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
