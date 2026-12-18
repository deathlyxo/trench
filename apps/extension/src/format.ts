// Number formatting for the panel. Pure, tested in format.test.ts.

const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉';
const compactFmt = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const compact2 = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });

/** Memecoin prices: $0.0₅4123 instead of $0.000004123. */
export function price(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n <= 0) return '–';
  if (n >= 1) return `$${n.toLocaleString('en', { maximumFractionDigits: n >= 1000 ? 0 : 4 })}`;
  // 4 significant digits, from the exponent (toFixed would expose float noise like 0.0011999999)
  let exp = Math.floor(Math.log10(n));
  let digits = Math.round(n / 10 ** (exp - 3));
  if (digits >= 10_000) { digits /= 10; exp += 1; }
  const zeros = -exp - 1;
  const sig = String(digits).replace(/0+$/, '') || '0';
  return zeros >= 4 ? `$0.0${[...String(zeros)].map((d) => SUBSCRIPT[+d]).join('')}${sig}` : `$0.${'0'.repeat(zeros)}${sig}`;
}

export const usd = (n: number | null | undefined, digits: 1 | 2 = 1) =>
  n == null || !Number.isFinite(n) ? '–' : `${n < 0 ? '-' : ''}$${(digits === 2 ? compact2 : compactFmt).format(Math.abs(n))}`;

/** Signed USD for P&L: +$12.3 / -$4.1 */
export const usdSigned = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}$${compact2.format(Math.abs(n))}`;

/** Native coin amounts: enough digits for 0.0012 ETH, not too many for 12.5 SOL. */
export function amount(n: number): string {
  const a = Math.abs(n);
  if (a === 0) return '0';
  if (a >= 1000) return compact2.format(n);
  if (a >= 1) return n.toLocaleString('en', { maximumFractionDigits: 3 });
  return Number(n.toPrecision(3)).toString();
}

export const qty = (n: number) => (Math.abs(n) >= 1000 ? compact2.format(n) : amount(n));

export const pct = (n: number | null | undefined, digits = 1) =>
  n == null || !Number.isFinite(n) ? '–' : `${n > 0 ? '+' : ''}${Math.abs(n) >= 1000 ? compactFmt.format(n) : n.toFixed(digits)}%`;

export function age(seconds: number | null | undefined): string {
  if (seconds == null) return '–';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h`;
  if (seconds < 86_400 * 60) return `${Math.round(seconds / 86_400)}d`;
  return `${Math.round(seconds / 86_400 / 30)}mo`;
}

export const ago = (ts: number, now = Date.now()) => age((now - ts) / 1000);

export const short = (address: string, a = 4, b = 4) => (address.length > a + b + 1 ? `${address.slice(0, a)}…${address.slice(-b)}` : address);

/** A market cap as people type it: "73000", "73K", "73.5k", "1.2M", "$2b" (commas and spaces ignored). Null if not one. */
export function parseMcap(raw: string): number | null {
  const m = /^\$?([\d.]+)([kmb])?$/i.exec(raw.replace(/[,\s]/g, ''));
  if (!m) return null;
  const n = Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]?.toLowerCase() as 'k' | 'm' | 'b'] ?? 1);
  return Number.isFinite(n) && n > 0 ? n : null;
}
