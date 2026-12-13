const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export const usd = (n: number | null | undefined) => (n == null ? '–' : `$${compact.format(n)}`);
export const qty = (n: number) => compact.format(n);
export const sol = (lamports: number) =>
  `◎${(lamports / 1e9).toLocaleString('en', { maximumFractionDigits: Math.abs(lamports) < 1e9 ? 4 : 2 })}`;
export const signedSol = (lamports: number) => `${lamports > 0 ? '+' : lamports < 0 ? '−' : ''}${sol(Math.abs(lamports))}`;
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
