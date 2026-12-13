// Pure, testable panel logic: coach tips before a trade, and plain-English results after one.
import type { MarketContext } from '../../../supabase/functions/_shared/market.ts';

export type Tip = { level: 'warn' | 'info'; text: string; lesson: string };

export type TipInput = {
  side: 'buy' | 'sell';
  context: Pick<MarketContext, 'liq_usd' | 'age_s' | 'chg_h1_pct' | 'buys_m5' | 'sells_m5'>;
  impactBps: number;
  tradeSol: number;
  balanceSol: number | null;
};

const pct = (n: number) => `${Math.round(n)}%`;

/** Mirrors the coach rules in docs/03-architecture.md, shown at the moment of the trade. */
export function preTradeTips({ side, context: c, impactBps, tradeSol, balanceSol }: TipInput): Tip[] {
  const tips: Tip[] = [];
  if (impactBps >= 500) {
    tips.push({
      level: 'warn',
      text: `Your order moves the price about ${pct(impactBps / 100)}. In a pool this size, smaller orders lose less.`,
      lesson: 'Reading a token: liquidity',
    });
  }
  if (side === 'sell') return tips;

  if (c.liq_usd != null && c.liq_usd < 10_000) {
    tips.push({ level: 'warn', text: 'Liquidity under $10k: getting out can cost far more than getting in.', lesson: 'Reading a token: liquidity' });
  }
  if (c.age_s != null && c.age_s < 300) {
    tips.push({ level: 'info', text: 'Under 5 minutes old. Most launches this young die fast: check holders and the dev wallet first.', lesson: 'Scams and rugs' });
  }
  if (c.chg_h1_pct != null && c.chg_h1_pct >= 100) {
    tips.push({
      level: 'warn',
      text: `Already up ${pct(c.chg_h1_pct)} in the last hour. Buying after a big pump is the most common FOMO mistake.`,
      lesson: 'Entries and exits',
    });
  }
  if (balanceSol && tradeSol > balanceSol * 0.2) {
    tips.push({
      level: 'warn',
      text: `That's ${pct((tradeSol / balanceSol) * 100)} of your balance on one coin. Many traders risk 1–5% per trade.`,
      lesson: 'Risk and sizing',
    });
  }
  if (c.buys_m5 != null && c.sells_m5 != null && c.sells_m5 > Math.max(10, c.buys_m5 * 2)) {
    tips.push({ level: 'info', text: 'Sellers outnumber buyers more than 2 to 1 in the last 5 minutes.', lesson: 'Reading a token: order flow' });
  }
  return tips;
}

export type TradeRow = {
  status: string;
  side: 'buy' | 'sell';
  qty_atoms: number | string;
  cash_lamports: number | string;
  impact_bps: number | null;
  slippage_bps: number | null;
  latency_ms: number | null;
};

const sol = (lamports: number) => `${(Math.abs(lamports) / 1e9).toLocaleString('en', { maximumFractionDigits: 4 })} SOL`;
const qty = (atoms: number, decimals: number) =>
  (Math.abs(atoms) / 10 ** decimals).toLocaleString('en', { maximumFractionDigits: 2 });

export function resultMessage(t: TradeRow, symbol: string, decimals: number): { ok: boolean; text: string } {
  const cash = Number(t.cash_lamports);
  const atoms = Number(t.qty_atoms);
  const extra = `Impact ${((t.impact_bps ?? 0) / 100).toFixed(1)}%, slippage ${((t.slippage_bps ?? 0) / 100).toFixed(1)}%, filled after ${t.latency_ms ?? 0} ms.`;
  switch (t.status) {
    case 'filled':
      return {
        ok: true,
        text: t.side === 'buy'
          ? `Bought ${qty(atoms, decimals)} ${symbol} for ${sol(cash)} incl. fees. ${extra}`
          : `Sold ${qty(atoms, decimals)} ${symbol} for ${sol(cash)} after fees. ${extra}`,
      };
    case 'failed_slippage':
      return { ok: false, text: `The price moved past your slippage limit during the ${t.latency_ms ?? ''} ms your order was in flight. Network fees (${sol(cash)}) were still charged, like on chain.` };
    case 'failed_pool_cap':
      return { ok: false, text: "Too big for this pool. A position can't exceed 10% of the pool's tokens." };
    case 'failed_no_liquidity':
      return { ok: false, text: 'No tradable SOL pool for this token right now. Nothing was charged.' };
    case 'failed_honeypot':
      return t.side === 'sell'
        ? { ok: false, text: `This token's creator can block transfers (freeze authority or transfer hook). Your sell failed like a real honeypot, and fees (${sol(cash)}) were charged.` }
        : { ok: false, text: "Ranked accounts can't buy tokens whose creator can block selling." };
    case 'failed_insufficient':
      return { ok: false, text: `Not enough ${t.side === 'buy' ? 'SOL' : symbol} for this order. Nothing was charged.` };
    case 'failed_stale':
      return { ok: false, text: "Couldn't get a fresh price. Nothing was charged. Try again." };
    case 'pending':
      return { ok: true, text: 'Still processing…' };
    default:
      return { ok: false, text: `Order ended with status "${t.status}".` };
  }
}

/** A DexScreener page path may hold a pair or a token address. Returns the token mint, or null if unknown. */
export function mintFromPairsResponse(json: unknown, address: string): string | null {
  const body = json as { pairs?: { baseToken?: { address?: string }; pairAddress?: string }[] | null; pair?: unknown } | null;
  const pairs = body?.pairs ?? (body?.pair ? [body.pair as { baseToken?: { address?: string }; pairAddress?: string }] : []);
  const match = pairs.find((p) => p?.pairAddress === address) ?? pairs[0];
  const mint = match?.baseToken?.address;
  return typeof mint === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint) ? mint : null;
}
