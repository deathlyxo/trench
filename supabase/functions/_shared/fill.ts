// Pure fill maths for paper orders. No I/O, so it runs in Deno (Edge Functions) and in Node tests alike.
// Money is bigint base units (lamports, token atoms); pool maths uses float UI units, converted at the edges.

export type Pool = {
  /** SOL in the pool (UI units) */
  solReserve: number;
  /** tokens in the pool (UI units) */
  tokenReserve: number;
  decimals: number;
  /** a launchpad's token tax on buys and sells, bps (flap.sh coins: up to 10%), taken off what goes in */
  taxBps?: number;
};

export type Side = 'buy' | 'sell';
export type Speed = 'normal' | 'fast' | 'turbo';

export const PLATFORM_FEE_BPS = 100n; // 1%, like typical trading terminals
export const BASE_FEE_LAMPORTS = 5_000n;
export const MAX_POOL_SHARE = 0.1; // a paper position may not exceed 10% of the pool's tokens
export const SPEEDS: Record<Speed, { minMs: number; maxMs: number; priorityLamports: bigint }> = {
  normal: { minMs: 800, maxMs: 1500, priorityLamports: 100_000n }, // 0.0001 SOL
  fast: { minMs: 300, maxMs: 600, priorityLamports: 1_000_000n }, // 0.001 SOL
  turbo: { minMs: 100, maxMs: 250, priorityLamports: 5_000_000n }, // 0.005 SOL
};

const LAMPORTS_PER_SOL = 1e9;

export function latencyMs(speed: Speed, rand = Math.random): number {
  const { minMs, maxMs } = SPEEDS[speed];
  return Math.round(minMs + rand() * (maxMs - minMs));
}

/**
 * Constant-product swap output that can't be gamed by splitting orders (paper trades never move the real pool).
 * Deliberately pessimistic, so leaderboards are never inflated:
 * - buy: priced as if this account's earlier buys were still in the pool, so the position's impact accumulates.
 * - sell: the position always pays full impact against the real pool. Selling q of P tokens returns
 *   E(P) − E(P − q), where E(Q) is the proceeds of dumping Q at once. Any split of sells sums to exactly E(P).
 */
export function swapOut(pool: Pool, side: Side, amountIn: number, positionTokens: number): number {
  const x = pool.solReserve;
  const y = pool.tokenReserve;
  if (!(x > 0 && y > 0) || !(amountIn > 0)) return 0;
  const k = x * y;
  if (side === 'buy') {
    const y0 = y - positionTokens;
    if (!(y0 > 0)) return 0;
    return y0 - k / (k / y0 + amountIn);
  }
  const dump = (q: number) => x - k / (y + q);
  const held = Math.max(positionTokens, amountIn);
  return dump(held) - dump(held - amountIn);
}

/** What selling the whole position would return now, in lamports. Used for exit value and leaderboards. */
export function exitValueLamports(pool: Pool, positionAtoms: bigint): bigint {
  const pos = atomsToUi(positionAtoms, pool.decimals);
  return solToLamports(swapOut(pool, 'sell', pos, pos));
}

export type FillRequest = {
  side: Side;
  /** buy: lamports to spend (platform fee comes out of this); sell: token atoms to sell */
  amount: bigint;
  positionAtoms: bigint;
  speed: Speed;
  maxSlippageBps: number;
};

export type FillStatus = 'filled' | 'failed_slippage' | 'failed_pool_cap' | 'failed_no_liquidity';

export type FillResult = {
  status: FillStatus;
  /** change to account cash, lamports (negative = spent) */
  cashDelta: bigint;
  /** change to position, token atoms */
  qtyDelta: bigint;
  feeLamports: bigint;
  priorityFeeLamports: bigint;
  impactBps: number;
  /** how much worse the fill was than the quote at order time (negative = better) */
  slippageBps: number;
};

/**
 * @param ref  pool when the order was placed (the user's quote)
 * @param live pool after the simulated latency (what actually fills)
 */
export function simulateFill(ref: Pool, live: Pool, req: FillRequest): FillResult {
  const priority = SPEEDS[req.speed].priorityLamports;
  const networkFee = BASE_FEE_LAMPORTS + priority;
  const pos = atomsToUi(req.positionAtoms, live.decimals);
  const none = { cashDelta: 0n, qtyDelta: 0n, feeLamports: 0n, priorityFeeLamports: 0n, impactBps: 0, slippageBps: 0 };

  if (req.amount <= 0n || !(live.solReserve > 0 && live.tokenReserve > 0 && ref.solReserve > 0 && ref.tokenReserve > 0)) {
    return { status: 'failed_no_liquidity', ...none };
  }

  const platformFee = req.side === 'buy' ? (req.amount * PLATFORM_FEE_BPS) / 10_000n : 0n;
  const amountIn =
    req.side === 'buy' ? lamportsToSol(req.amount - platformFee) : atomsToUi(req.amount, live.decimals);

  const expected = swapOut(ref, req.side, amountIn, pos);
  const got = swapOut(live, req.side, amountIn, pos);
  const slippageBps = expected > 0 ? Math.round(((expected - got) / expected) * 10_000) : 0;

  // Checked before "sending", so no network fee: a real terminal would refuse this size up front.
  if (req.side === 'buy' && pos + got > live.tokenReserve * MAX_POOL_SHARE) {
    return { status: 'failed_pool_cap', ...none, slippageBps };
  }

  // Like on chain: a transaction that fails its slippage limit still pays network and priority fees.
  if (got <= 0 || got < expected * (1 - req.maxSlippageBps / 10_000)) {
    return { ...none, status: 'failed_slippage', cashDelta: -networkFee, priorityFeeLamports: priority, slippageBps };
  }

  const impactBps = Math.round(impact(live, req.side, amountIn, got) * 10_000);

  if (req.side === 'buy') {
    return {
      status: 'filled',
      cashDelta: -(req.amount + networkFee),
      qtyDelta: uiToAtoms(got, live.decimals),
      feeLamports: platformFee,
      priorityFeeLamports: priority,
      impactBps,
      slippageBps,
    };
  }

  const gross = solToLamports(got);
  const sellFee = (gross * PLATFORM_FEE_BPS) / 10_000n;
  return {
    status: 'filled',
    cashDelta: gross - sellFee - networkFee,
    qtyDelta: -req.amount,
    feeLamports: sellFee,
    priorityFeeLamports: priority,
    impactBps,
    slippageBps,
  };
}

/** Price impact against the market price the user sees (the real pool's spot price). */
function impact(pool: Pool, side: Side, amountIn: number, out: number): number {
  const spot = side === 'buy' ? pool.tokenReserve / pool.solReserve : pool.solReserve / pool.tokenReserve;
  return 1 - out / amountIn / spot;
}

export const lamportsToSol = (l: bigint) => Number(l) / LAMPORTS_PER_SOL;
export const solToLamports = (sol: number) => BigInt(Math.floor(sol * LAMPORTS_PER_SOL));
export const atomsToUi = (a: bigint, decimals: number) => Number(a) / 10 ** decimals;
export const uiToAtoms = (ui: number, decimals: number) => BigInt(Math.floor(ui * 10 ** decimals));
