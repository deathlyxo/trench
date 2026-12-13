'use client';
import { useEffect, useState } from 'react';
import CoinIcon from '../../../components/CoinIcon';
import Sparkline from '../../../components/Sparkline';
import { age, pct, tone, usd } from '../../../lib/format';
import { boostedMints, checkpoints, coins, latestMints, price, type Coin } from '../../../lib/market';

const TABS = {
  new: { label: 'New', note: 'The newest token pages on DexScreener. Most of these go to zero.' },
  boosted: { label: 'Boosted', note: 'Coins that paid DexScreener for promotion. A boost is an ad, not a sign of quality.' },
  gainers: { label: 'Top gainers', note: 'New and boosted coins with the biggest move in the last hour. Big pumps often reverse.' },
} as const;
type Tab = keyof typeof TABS;

/** Warning signs worth a second look. Not verdicts: each one is a lesson topic. */
function flags(c: Coin) {
  const f: string[] = [];
  if (c.liq != null && c.mcap && c.liq / c.mcap < 0.05) f.push('Thin pool');
  if (c.ageS != null && c.ageS < 3600) f.push('Under 1h old');
  if (c.buys24 != null && c.sells24 != null && c.sells24 > c.buys24) f.push('More sells');
  return f;
}

async function load(tab: Tab): Promise<Coin[]> {
  if (tab === 'new') return coins(await latestMints());
  if (tab === 'boosted') return coins(await boostedMints());
  const [a, b] = await Promise.all([latestMints(), boostedMints()]);
  const all = await coins([...a.slice(0, 15), ...b.slice(0, 15)]);
  return all.sort((x, y) => (y.chg.h1 ?? -Infinity) - (x.chg.h1 ?? -Infinity));
}

export default function Coins() {
  const [tab, setTab] = useState<Tab>('new');
  const [rows, setRows] = useState<Coin[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setRows(null);
    const tick = () =>
      load(tab)
        .then((r) => live && (setRows(r), setFailed(false)))
        .catch(() => live && setFailed(true));
    void tick();
    const id = setInterval(() => !document.hidden && void tick(), 30_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [tab]);

  const top = (rows ?? []).filter((c) => c.vol24).sort((a, b) => b.vol24! - a.vol24!).slice(0, 3);

  return (
    <>
      <div className="tabs" role="tablist" aria-label="Coin lists">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className="tab" onClick={() => setTab(t)}>
            {TABS[t].label}
          </button>
        ))}
        <span className="tabs-note">
          <span className="live-dot" aria-hidden /> Live, every 30s
        </span>
      </div>
      <p className="muted tab-note">{TABS[tab].note}</p>

      {failed && <div className="notice">Couldn't reach DexScreener. Retrying shortly.</div>}

      <div className="spot-grid">
        {rows === null
          ? Array.from({ length: 3 }, (_, i) => <div key={i} className="spot glass skeleton" />)
          : top.map((c) => (
              <a key={c.mint} className="spot glass" href={`https://gmgn.ai/sol/token/${c.mint}`} target="_blank" rel="noopener noreferrer">
                <span className="spot-head">
                  <CoinIcon coin={c} size={40} />
                  <span>
                    <span className="muted">{c.symbol}/SOL</span>
                    <b>{c.name}</b>
                  </span>
                </span>
                <span className="spot-label muted">Price</span>
                <span className="spot-price num">{price(c.priceUsd)}</span>
                <span className={`pill num ${tone(c.chg.h24) ?? ''}`}>{pct(c.chg.h24)} 24h</span>
                <span className="spot-chart">
                  <Sparkline points={checkpoints(c)} w={280} h={70} />
                </span>
              </a>
            ))}
      </div>

      <div className="table-wrap glass">
        <table className="data coins">
          <thead>
            <tr>
              <th>Coin</th>
              <th className="r">Price</th>
              <th className="r">1h</th>
              <th className="r">24h</th>
              <th>24h shape</th>
              <th className="r">Market cap</th>
              <th className="r">Liquidity</th>
              <th className="r">Volume 24h</th>
              <th className="r">Age</th>
              <th>Check first</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((c) => (
              <tr key={c.mint}>
                <td>
                  <a className="coin-cell" href={`https://gmgn.ai/sol/token/${c.mint}`} target="_blank" rel="noopener noreferrer">
                    <CoinIcon coin={c} size={30} />
                    <span>
                      <b>{c.symbol || '???'}</b>
                      <span className="muted">{c.name}</span>
                    </span>
                  </a>
                </td>
                <td className="r num">{price(c.priceUsd)}</td>
                <td className={`r num ${tone(c.chg.h1) ?? ''}`}>{pct(c.chg.h1)}</td>
                <td className={`r num ${tone(c.chg.h24) ?? ''}`}>{pct(c.chg.h24)}</td>
                <td>
                  <Sparkline points={checkpoints(c)} w={90} h={28} fill={false} />
                </td>
                <td className="r num">{usd(c.mcap)}</td>
                <td className="r num">{usd(c.liq)}</td>
                <td className="r num">{usd(c.vol24)}</td>
                <td className="r num">{age(c.ageS)}</td>
                <td>
                  <span className="flags">
                    {flags(c).map((f) => (
                      <span key={f} className="flag">{f}</span>
                    ))}
                  </span>
                </td>
              </tr>
            ))}
            {rows?.length === 0 && (
              <tr>
                <td colSpan={10} className="muted">No coins with a pool right now.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="muted fine">
        The 24h shape joins five real checkpoints (24h, 6h, 1h and 5m ago, and now), not every trade.
      </p>
    </>
  );
}
