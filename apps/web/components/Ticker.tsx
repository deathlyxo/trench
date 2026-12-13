'use client';
import { useEffect, useState } from 'react';
import { coins, MAJORS, price, type Coin } from '../lib/market';
import { pct, tone } from '../lib/format';
import CoinIcon from './CoinIcon';

// copies of the coin list in one lap: a lap must be wider than the widest screen, or the loop shows a gap
const COPIES = 4;

/** A slow marquee of well-known Solana coins at live prices. */
export default function Ticker() {
  const [rows, setRows] = useState<Coin[]>([]);

  useEffect(() => {
    let live = true;
    const tick = () => coins(MAJORS).then((r) => live && setRows(r)).catch(() => {});
    void tick();
    const id = setInterval(() => !document.hidden && void tick(), 30_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);

  if (!rows.length) return <div className="ticker" aria-hidden />;
  const lap = Array.from({ length: COPIES }, (_, i) =>
    rows.map((c) => (
      <span key={`${i}-${c.mint}`} className="tick">
        <CoinIcon coin={c} size={20} />
        <b>{c.symbol}</b>
        <span className="num">{price(c.priceUsd)}</span>
        <span className={`num ${tone(c.chg.h24) ?? ''}`}>{pct(c.chg.h24)}</span>
      </span>
    )),
  );

  return (
    <div className="ticker" aria-label="Live prices, 24 hour change">
      {/* two identical laps, slid by exactly one lap, so the loop never ends or jumps */}
      <div className="ticker-track" style={{ animationDuration: `${rows.length * COPIES * 6}s` }}>
        <span className="ticker-dup">{lap}</span>
        <span aria-hidden className="ticker-dup">{lap}</span>
      </div>
    </div>
  );
}
