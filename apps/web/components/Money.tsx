'use client';
import { createContext, useContext, useEffect, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { TICKER, qty, usd, type Chain } from '../lib/format';
import { nativeUsd } from '../lib/market';

// Like the extension: click any amount to switch every amount on the page between the chain's coin and USD.
// USD uses today's coin price (display only). The choice is remembered in this browser.
type Unit = 'coin' | 'usd';
type Ctx = { chain: Chain; unit: Unit; toggle: () => void; coinUsd: number | null };
const MoneyCtx = createContext<Ctx>({ chain: 'solana', unit: 'coin', toggle: () => {}, coinUsd: null });
const KEY = 'trench.unit';

export function MoneyProvider({ chain, children }: { chain: Chain; children: React.ReactNode }) {
  const [unit, setUnit] = useState<Unit>('coin');
  const [prices, setPrices] = useState<Partial<Record<Chain, number>>>({});
  useEffect(() => {
    if (localStorage.getItem(KEY) === 'usd') setUnit('usd');
  }, []);
  useEffect(() => {
    if (unit !== 'usd' || prices[chain] != null) return;
    void nativeUsd(chain).then((u) => u && setPrices((p) => ({ ...p, [chain]: u })), () => {});
  }, [unit, chain, prices]);
  const toggle = () =>
    setUnit((u) => {
      const next = u === 'coin' ? 'usd' : 'coin';
      localStorage.setItem(KEY, next);
      return next;
    });
  return <MoneyCtx.Provider value={{ chain, unit, toggle, coinUsd: prices[chain] ?? null }}>{children}</MoneyCtx.Provider>;
}

export const useMoney = () => useContext(MoneyCtx);

/** The chain coin's mark (simplified drawings: SOL bars, BNB diamonds, an ETH diamond). */
export function CoinMark({ chain }: { chain: Chain }) {
  return <span className={`coin-mark coin-${chain}`} role="img" aria-label={TICKER[chain]} />;
}

const coinDigits = (n: number, compact = false) =>
  compact
    ? n.toLocaleString('en', n < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: n < 10 ? 1 : 0 })
    : n.toLocaleString('en', { maximumFractionDigits: n < 1 ? 4 : 2 });

/** At most about four characters (no $ or coin mark), for the smallest spaces: 28, 2.8, 0.05, 1.2K. */
export const tinyDigits = (n: number) =>
  n >= 1000 ? qty(n) : n >= 10 ? String(Math.round(n)) : n >= 0.1 ? String(Math.round(n * 10) / 10) : n ? n.toPrecision(1) : '0';

/** An amount in 1e9 units of the chain's coin (lamports, nano-BNB, nano-ETH). `signed` shows + for gains;
 *  `compact` rounds harder, for tight spaces; `tiny` drops the $ or coin mark too, for the smallest (calendar days). */
export function Money({ v, signed = false, compact = false, tiny = false }: { v: number; signed?: boolean; compact?: boolean; tiny?: boolean }) {
  const { chain, unit, toggle, coinUsd } = useMoney();
  const sign = v > 0 && signed ? '+' : v < 0 ? '−' : '';
  const abs = Math.abs(v) / 1e9;
  const flip = (e: MouseEvent | KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation(); // amounts inside links or rows must not navigate
    toggle();
  };
  return (
    <span
      className="money"
      role="button"
      tabIndex={0}
      title={`Click to show in ${unit === 'coin' ? 'USD' : TICKER[chain]}`}
      onClick={flip}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && flip(e)}
    >
      <span key={unit} className="swap-in">
        {tiny ? (
          unit === 'usd' && coinUsd == null ? '…' : `${sign}${tinyDigits(unit === 'usd' ? abs * coinUsd! : abs)}`
        ) : unit === 'usd' ? (
          coinUsd == null ? '…' : `${sign}${usd(abs * coinUsd)}`
        ) : (
          <>
            {sign}
            <CoinMark chain={chain} />
            {coinDigits(abs, compact)}
          </>
        )}
      </span>
    </span>
  );
}
