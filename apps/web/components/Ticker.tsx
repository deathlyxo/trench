'use client';
import { useEffect, useState } from 'react';
import { coins, MAJORS, price, type Coin } from '../lib/market';
import { pct, tone } from '../lib/format';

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
  const items = rows.map((c) => (
    <span key={c.mint} className="tick">
      <b>{c.symbol}</b>
      <span className="num">{price(c.priceUsd)}</span>
      <span className={`num ${tone(c.chg.h24) ?? ''}`}>{pct(c.chg.h24)}</span>
    </span>
  ));

  return (
    <div className="ticker" aria-label="Live prices, 24 hour change">
      {/* doubled so the loop is seamless */}
      <div className="ticker-track">
        {items}
        <span aria-hidden className="ticker-dup">{items}</span>
      </div>
    </div>
  );
}
