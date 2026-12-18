'use client';
import { age, coinUrl, date, pct, tone, usd } from '../lib/format';
import CoinPic from './CoinPic';
import { Money, useMoney } from './Money';

/** One coin from the first buy while flat until fully sold (or still open), like the extension's Activity. */
export type Round = {
  symbol: string | null; address: string; opened_at: string; closed_at: string | null; last_at: string;
  buys: number; sells: number; spent_lamports: string; received_lamports: string;
  entry_mcap: number | null; exit_mcap: number | null;
};

/** How long a round was held: seconds for quick flips, then minutes, hours, days. */
const held = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : age(ms / 1000));

export default function RoundsTable({ rounds }: { rounds: Round[] }) {
  const { chain } = useMoney();
  if (!rounds.length) return <p className="pf-empty">No trades yet.</p>;
  return (
    <div className="table-wrap">
      <table className="data pf-table">
        <thead>
          <tr><th>Coin</th><th className="r rt-mc">Entry → exit MC</th><th className="r rt-opened">Opened</th><th className="r">Held</th><th className="r">P&amp;L</th></tr>
        </thead>
        <tbody>
          {rounds.map((r) => {
            const spent = Number(r.spent_lamports);
            const pnl = Number(r.received_lamports) - spent;
            const open = r.closed_at == null;
            const ms = new Date(open ? Date.now() : r.closed_at!).getTime() - new Date(r.opened_at).getTime();
            return (
              <tr key={`${r.address}-${r.opened_at}`} title={`${r.buys} buy${r.buys === 1 ? '' : 's'}, ${r.sells} sell${r.sells === 1 ? '' : 's'}`}>
                <td>
                  <span className="pf-coin-cell">
                    <CoinPic chain={chain} address={r.address} symbol={r.symbol ?? '?'} link />
                    <span>
                      <a href={coinUrl(chain, r.address)} target="_blank" rel="noopener noreferrer">{r.symbol ?? r.address.slice(0, 6)}</a>
                      <span className="muted">in <Money v={spent} /></span>
                    </span>
                  </span>
                </td>
                <td className="r num rt-mc">{usd(r.entry_mcap)} → {open ? 'open' : usd(r.exit_mcap)}</td>
                <td className="r muted rt-opened">{date(r.opened_at)}</td>
                <td className="r num">{held(ms)}</td>
                <td className={`r num ${open ? '' : tone(pnl) ?? ''}`}>
                  {open ? <span className="muted">Open</span> : <><Money v={pnl} signed /><span className="pf-table-sub">{pct(spent ? (100 * pnl) / spent : 0, 0)}</span></>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
