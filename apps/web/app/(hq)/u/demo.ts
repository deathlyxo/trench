import type { ProfileData, Style } from './Profile';

// Sample profile for reviewing the page locally (/u/?demo), before anyone has traded. Never used in production.
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
const ymd = (ago: number) => day(ago).slice(0, 10);
const SOL = 1e9;
// real mints, so the holdings show live values
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const GOAT = 'CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump';
const pnl = [[60, 0.4], [55, 1.1], [48, 0.7], [41, 1.9], [33, 1.4], [27, 2.6], [20, 2.1], [17, 2.4], [16, 2.9], [14, 3.4], [12, 3.6], [11, 3.2], [9, 3.0], [7, 3.5], [6, 3.9], [4, 4.2], [3, 4.4], [2, 4.0], [1, 4.05]];

export const DEMO: ProfileData = {
  handle: 'degen_dora',
  avatar_url: null,
  banner_url: null,
  bio: 'Learning to sell the top, one rug at a time. Only buys after checking the pool.',
  is_public: true,
  is_me: true,
  joined_at: day(64),
  stats: { rank: 12, return_pct: 31.4, pnl_lamports: 3.14 * SOL, trades: 86, wins: 19, closed: 31 },
  realised_lamports: String(4.05 * SOL),
  sold_cost_lamports: String(13.2 * SOL),
  pnl_series: pnl.map(([ago, v]) => ({ d: ymd(ago!), pnl: String(Math.round(v! * SOL)) })),
  best: [
    { symbol: 'WIFHAT', address: 'demo1', realised_lamports: String(2.3 * SOL), return_pct: 184, sold_at: day(27) },
    { symbol: 'POPCAT', address: 'demo2', realised_lamports: String(1.2 * SOL), return_pct: 61, sold_at: day(14) },
    { symbol: 'MOODENG', address: 'demo3', realised_lamports: String(0.62 * SOL), return_pct: 38, sold_at: day(4) },
  ],
  worst: [
    { symbol: 'RUGCOIN', address: 'demo4', realised_lamports: String(-0.95 * SOL), return_pct: -91, sold_at: day(48) },
    { symbol: 'FOMO', address: 'demo5', realised_lamports: String(-0.5 * SOL), return_pct: -42, sold_at: day(20) },
    { symbol: 'LATEAPE', address: 'demo8', realised_lamports: String(-0.21 * SOL), return_pct: -17, sold_at: day(9) },
  ],
  holdings: [
    { symbol: 'BONK', address: BONK, decimals: 5, qty_atoms: String(1.2e11), cost_lamports: String(0.8 * SOL), opened_at: day(2) },
    { symbol: 'GOAT', address: GOAT, decimals: 6, qty_atoms: String(4.1e9), cost_lamports: String(0.35 * SOL), opened_at: day(0.3) },
  ],
  // closed round trips [symbol, spent SOL, got back SOL, days ago], so performance and trade history have rows
  rounds: ([
    ['WIFHAT', 1.25, 3.55, 27], ['POPCAT', 1.97, 3.17, 14], ['MOODENG', 1.6, 2.22, 4], ['PNUT', 0.8, 0.95, 9], ['CHILLGUY', 0.5, 0.51, 6],
    ['GIGA', 0.6, 0.42, 3], ['RUGCOIN', 1.04, 0.09, 48], ['FARTCOIN', 0.7, 0.33, 20], ['ZEREBRO', 0.9, 0.61, 11], ['AI16Z', 0.4, 1.3, 2],
  ] as const).map(([symbol, spent, got, ago], i) => ({
    symbol, address: `demo-r${i}`, opened_at: day(ago + 1), closed_at: day(ago), last_at: day(ago), buys: 1 + (i % 3), sells: 1 + (i % 2),
    spent_lamports: String(spent * SOL), received_lamports: String(got * SOL), entry_mcap: 120_000 + i * 90_000, exit_mcap: 80_000 + i * 160_000,
  })),
  activity: Array.from({ length: 60 }, (_, i) => ({ d: ymd(i), n: [0, 2, 5, 1, 8, 0, 3, 12, 0, 1][i % 10]! })).filter((a) => a.n > 0),
  trades: [
    { side: 'buy', symbol: 'GOAT', address: GOAT, decimals: 6, qty_atoms: String(4.1e9), cash_lamports: String(-0.35 * SOL), mcap_usd: 412000, created_at: day(0.3) },
    { side: 'sell', symbol: 'MOODENG', address: 'demo3', decimals: 6, qty_atoms: String(-2e9), cash_lamports: String(2.25 * SOL), mcap_usd: 1_800_000, created_at: day(4) },
    { side: 'buy', symbol: 'BONK', address: BONK, decimals: 5, qty_atoms: String(1.2e11), cash_lamports: String(-0.8 * SOL), mcap_usd: 9_400_000, created_at: day(2) },
  ],
};

export const DEMO_STYLE: Style = {
  trades: 31, buys: 52, sells: 34, volume_lamports: String(61.8 * SOL), avg_buy_lamports: String(0.62 * SOL),
  avg_entry_mcap: 840_000, avg_hold_seconds: 3 * 3600 + 1200,
  top_coins: [
    { symbol: 'WIFHAT', address: 'demo1', trades: 9, volume_lamports: String(8.4 * SOL), realised_lamports: String(2.3 * SOL) },
    { symbol: 'BONK', address: BONK, trades: 7, volume_lamports: String(6.1 * SOL), realised_lamports: String(0.4 * SOL) },
    { symbol: 'POPCAT', address: 'demo2', trades: 6, volume_lamports: String(5.2 * SOL), realised_lamports: String(1.2 * SOL) },
    { symbol: 'RUGCOIN', address: 'demo4', trades: 5, volume_lamports: String(3.9 * SOL), realised_lamports: String(-0.9 * SOL) },
    { symbol: 'GOAT', address: GOAT, trades: 4, volume_lamports: String(2.2 * SOL), realised_lamports: '0' },
  ],
};
