import type { ProfileData } from './Profile';

// Sample profile for reviewing the page locally (/u/?demo), before anyone has traded. Never used in production.
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
const ymd = (ago: number) => day(ago).slice(0, 10);
const SOL = 1e9;
const pnl = [[60, 0.4], [55, 1.1], [48, 0.7], [41, 1.9], [33, 1.4], [27, 2.6], [20, 2.1], [14, 3.4], [9, 3.0], [4, 4.2], [1, 4.05]];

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
  ],
  holdings: [
    { symbol: 'BONK', address: 'demo6', decimals: 5, qty_atoms: String(1.2e11), cost_lamports: String(0.8 * SOL), opened_at: day(2) },
    { symbol: 'GOAT', address: 'demo7', decimals: 6, qty_atoms: String(4.1e9), cost_lamports: String(0.35 * SOL), opened_at: day(0.3) },
  ],
  activity: Array.from({ length: 60 }, (_, i) => ({ d: ymd(i), n: [0, 2, 5, 1, 8, 0, 3, 12, 0, 1][i % 10]! })).filter((a) => a.n > 0),
  trades: [
    { side: 'buy', symbol: 'GOAT', address: 'demo7', decimals: 6, qty_atoms: String(4.1e9), cash_lamports: String(-0.35 * SOL), mcap_usd: 412000, created_at: day(0.3) },
    { side: 'sell', symbol: 'MOODENG', address: 'demo3', decimals: 6, qty_atoms: String(-2e9), cash_lamports: String(2.25 * SOL), mcap_usd: 1_800_000, created_at: day(4) },
    { side: 'buy', symbol: 'BONK', address: 'demo6', decimals: 5, qty_atoms: String(1.2e11), cash_lamports: String(-0.8 * SOL), mcap_usd: 9_400_000, created_at: day(2) },
  ],
};
