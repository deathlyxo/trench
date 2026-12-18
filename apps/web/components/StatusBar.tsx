'use client';
import { useEffect, useRef, useState } from 'react';
import type { Chain } from '../lib/format';
import { nativeUsd } from '../lib/market';
import { CoinMark } from './Money';

// The bar pinned to the bottom of every HQ page: paper mode, live chain-coin prices, UTC time (the calendar's clock).
const COINS: { chain: Chain; label: string }[] = [
  { chain: 'solana', label: 'SOL' },
  { chain: 'bsc', label: 'BNB' },
  { chain: 'robinhood', label: 'ETH' },
];

function Price({ chain, label }: { chain: Chain; label: string }) {
  const [v, setV] = useState<number | null>(null);
  const [dir, setDir] = useState('');
  const last = useRef<number | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = () =>
      !document.hidden &&
      nativeUsd(chain).then(
        (u) => {
          if (!alive || !u) return;
          if (last.current != null && u !== last.current) setDir(u > last.current ? 'up' : 'down');
          last.current = u;
          setV(u);
        },
        () => {},
      );
    tick();
    const id = setInterval(tick, 20_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [chain]);
  return (
    <span className="sb-price" title={`${label} price in USD, live`}>
      <CoinMark chain={chain} />
      <span className="sb-sym">{label}</span>
      {/* keyed on the price: each new reading fades in, tinted the way it moved */}
      <span key={v ?? 0} className={`num sb-val swap-in ${dir}`}>{v == null ? '…' : `$${v.toLocaleString('en', { maximumFractionDigits: v < 100 ? 2 : 1 })}`}</span>
    </span>
  );
}

function Clock() {
  const [t, setT] = useState('');
  useEffect(() => {
    const tick = () => setT(new Date().toISOString().slice(11, 16));
    tick();
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, []);
  return <span className="num sb-clock" title="Days on Trench run on UTC">{t || '--:--'} UTC</span>;
}

export default function StatusBar() {
  return (
    <div className="statusbar" role="contentinfo" aria-label="Live prices">
      <span className="sb-paper" title="Every trade here is paper money">Paper</span>
      <span className="sb-live"><span className="live-dot" /> Live</span>
      <span className="sb-sep" aria-hidden />
      {COINS.map((c) => <Price key={c.chain} {...c} />)}
      <span className="sb-fill" />
      <span className="sb-note">Fake money, real prices. Not financial advice.</span>
      <span className="sb-sep" aria-hidden />
      <Clock />
    </div>
  );
}
