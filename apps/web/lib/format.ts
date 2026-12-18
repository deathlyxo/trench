const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export const usd = (n: number | null | undefined) => (n == null ? '–' : `$${compact.format(n)}`);
export const qty = (n: number) => compact.format(n);
/** Server amounts are 1e9 units of the chain's coin on every chain (lamports, nano-BNB, nano-ETH). */
export type Chain = 'solana' | 'bsc' | 'robinhood';
export const CHAINS: { id: Chain; label: string }[] = [
  { id: 'solana', label: 'SOL' },
  { id: 'bsc', label: 'BSC' },
  { id: 'robinhood', label: 'RH' },
];
/** Each chain's coin: Robinhood Chain runs on ETH. */
export const TICKER: Record<Chain, string> = { solana: 'SOL', bsc: 'BNB', robinhood: 'ETH' };
/** The coin's page on GMGN, where a trader opens it to trade with the extension. */
const GMGN: Record<Chain, string> = { solana: 'sol', bsc: 'bsc', robinhood: 'robinhood' };
export const coinUrl = (chain: Chain, address: string) => `https://gmgn.ai/${GMGN[chain]}/token/${address}`;
export const asChain = (v: string | null): Chain => (v === 'bsc' || v === 'robinhood' ? v : 'solana');

/** Plain-text amounts (tooltips, labels); on screen use <Money>, which shows the coin's mark and switches to USD. */
export const sol = (lamports: number, ticker = 'SOL') =>
  `${(lamports / 1e9).toLocaleString('en', { maximumFractionDigits: Math.abs(lamports) < 1e9 ? 4 : 2 })} ${ticker}`;
export const signedSol = (lamports: number, ticker = 'SOL') =>
  `${lamports > 0 ? '+' : lamports < 0 ? '−' : ''}${sol(Math.abs(lamports), ticker)}`;
export const pct = (n: number | null | undefined, digits = 1) =>
  n == null ? '–' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}%`;
export const tone = (n: number | null | undefined) => (n == null || n === 0 ? undefined : n > 0 ? 'up' : 'down');

export function age(seconds: number | null | undefined) {
  if (seconds == null) return '–';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 86_400)}d`;
}

export const date = (iso: string) =>
  new Date(iso).toLocaleString('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
