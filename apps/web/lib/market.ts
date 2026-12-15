// Display-only market data from DexScreener's free API (no key). Never used to price trades: the server does that.

export type Coin = {
  mint: string;
  symbol: string;
  name: string;
  icon: string | null;
  priceUsd: number;
  chg: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
  mcap: number | null;
  liq: number | null;
  vol24: number | null;
  ageS: number | null;
  buys24: number | null;
  sells24: number | null;
  url: string;
};

const API = 'https://api.dexscreener.com';
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// token data is attacker-controlled: only show icons from DexScreener's own CDN
const icon = (u: unknown) => (typeof u === 'string' && /^https:\/\/(cdn|dd)\.dexscreener\.com\//.test(u) ? u : null);

/** Well-known Solana coins for the ticker. */
export const MAJORS = [
  'So11111111111111111111111111111111111111112', // SOL
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', // BONK
  'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', // WIF
  '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr', // POPCAT
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', // JUP
];

type Pair = {
  baseToken?: { address?: string; symbol?: string; name?: string };
  priceUsd?: string;
  priceChange?: Record<string, number>;
  liquidity?: { usd?: number };
  marketCap?: number;
  fdv?: number;
  volume?: { h24?: number };
  txns?: { h24?: { buys?: number; sells?: number } };
  pairCreatedAt?: number;
  info?: { imageUrl?: string };
  url?: string;
};

/** DexScreener /tokens/v1 response for up to 30 mints (invalid ones dropped). */
export async function pairsFor(mints: string[]): Promise<{ mints: string[]; pairs: unknown }> {
  const ok = [...new Set(mints.filter((m) => MINT.test(m)))].slice(0, 30);
  if (!ok.length) return { mints: [], pairs: [] };
  return { mints: ok, pairs: await fetch(`${API}/tokens/v1/solana/${ok.join(',')}`).then((r) => r.json()) };
}

export async function coins(mints: string[]): Promise<Coin[]> {
  const r = await pairsFor(mints);
  return coinsFromPairs(r.pairs, r.mints);
}

/** One row per mint, from its deepest pair, in the order the mints were given. */
export function coinsFromPairs(raw: unknown, mints: string[], now = Date.now()): Coin[] {
  if (!Array.isArray(raw)) return [];
  const pairs = raw as Pair[];
  return mints.flatMap((mint) => {
    const best = pairs
      .filter((p) => p?.baseToken?.address === mint && Number(p.priceUsd) > 0)
      .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
    if (!best) return [];
    const c = best.priceChange ?? {};
    return [
      {
        mint,
        symbol: String(best.baseToken?.symbol ?? '').slice(0, 16),
        name: String(best.baseToken?.name ?? '').slice(0, 48),
        icon: icon(best.info?.imageUrl),
        priceUsd: Number(best.priceUsd),
        chg: { m5: num(c.m5), h1: num(c.h1), h6: num(c.h6), h24: num(c.h24) },
        mcap: num(best.marketCap ?? best.fdv),
        liq: num(best.liquidity?.usd),
        vol24: num(best.volume?.h24),
        ageS: best.pairCreatedAt ? Math.max(0, Math.round((now - best.pairCreatedAt) / 1000)) : null,
        buys24: num(best.txns?.h24?.buys),
        sells24: num(best.txns?.h24?.sells),
        url: `https://dexscreener.com/solana/${mint}`,
      },
    ];
  });
}

async function listMints(path: string): Promise<string[]> {
  const list = await fetch(`${API}${path}`).then((r) => r.json());
  return (Array.isArray(list) ? list : [])
    .filter((x: { chainId?: string }) => x?.chainId === 'solana')
    .map((x: { tokenAddress?: string }) => String(x.tokenAddress ?? ''));
}

/** Newest token pages on DexScreener (Solana). */
export const latestMints = () => listMints('/token-profiles/latest/v1');
/** Tokens with the most paid boosts: an ad, not a quality signal. */
export const boostedMints = () => listMints('/token-boosts/top/v1');

/** Price at the 24h, 6h, 1h and 5m checkpoints and now, rebuilt from DexScreener's % changes. */
export function checkpoints(c: Coin): number[] {
  const back = (p: number | null) => (p == null || p <= -100 ? null : c.priceUsd / (1 + p / 100));
  return [back(c.chg.h24), back(c.chg.h6), back(c.chg.h1), back(c.chg.m5), c.priceUsd].filter(
    (v): v is number => v != null,
  );
}

export function price(n: number) {
  if (n >= 1) return `$${n.toLocaleString('en', { maximumFractionDigits: 2 })}`;
  // tiny memecoin prices in DexScreener's style: $0.0₅123 = $0.00000123 (five zeros after the point)
  const zeros = Math.floor(-Math.log10(n));
  if (zeros < 4) return `$${n.toPrecision(3)}`;
  const sub = String(zeros).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[Number(d)]!);
  return `$0.0${sub}${Math.round(n * 10 ** (zeros + 3))}`;
}

const WRAPPED_NATIVE = {
  solana: 'So11111111111111111111111111111111111111112',
  bsc: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
  robinhood: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
} as const;
const STABLES = /^(USDC|USDT|USD1|USDG|FDUSD|DAI|USDC\.E|BUSD)$/i;

/** USD price of a chain's coin (SOL, BNB, ETH) from its deepest stablecoin pair. Display only. */
export async function nativeUsd(chain: keyof typeof WRAPPED_NATIVE): Promise<number | null> {
  const wrapped = WRAPPED_NATIVE[chain];
  const res = await fetch(`https://api.dexscreener.com/tokens/v1/${chain}/${wrapped}`, { signal: AbortSignal.timeout(5000) });
  const pairs = res.ok ? ((await res.json()) as (Pair & { quoteToken?: { symbol?: string } })[]) : [];
  const best = (Array.isArray(pairs) ? pairs : [])
    .filter((p) => p.baseToken?.address?.toLowerCase() === wrapped.toLowerCase() && STABLES.test(p.quoteToken?.symbol ?? ''))
    .sort((a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0))[0];
  const usd = Number(best?.priceUsd);
  return usd > 0 ? usd : null;
}
