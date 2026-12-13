import type { Coin } from '../lib/market';

/** Token image from DexScreener's CDN, or a lettered disc. */
export default function CoinIcon({ coin, size = 32 }: { coin: Pick<Coin, 'icon' | 'symbol'>; size?: number }) {
  return coin.icon ? (
    // eslint-disable-next-line @next/next/no-img-element -- static export, external CDN
    <img className="coin-icon" src={coin.icon} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" />
  ) : (
    <span className="coin-icon" style={{ width: size, height: size }} aria-hidden>
      {(coin.symbol || '?').slice(0, 1)}
    </span>
  );
}
