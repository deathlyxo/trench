// Launchpad bonding curves and Uniswap v4 pools on BSC and Robinhood Chain, read with eth_call (no keys). Pure decoders
// of the raw call results (no I/O): price.ts makes the calls. Layouts and selectors were checked against live tokens and
// the contracts' own price fields on 18 Dec 2026. Every curve here is constant product on virtual reserves, so a fill is
// simulated like any pool (launchpad fees on top of ours are left out: they cost the trader ~1-4% more on chain).

/** The 32-byte words of an ABI-encoded return value. */
export const words = (hex: string | null): bigint[] =>
  hex && hex.length >= 66 ? (hex.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w)) : [];
export const asAddress = (w: bigint) => '0x' + w.toString(16).padStart(40, '0').slice(-40);
export const padAddress = (a: string) => a.slice(2).toLowerCase().padStart(64, '0');

/** Curve state: raw virtual reserves (wei of the quote coin, token wei), the quote coin (null = BNB / ETH) and the
 * launchpad's own price (quote wei per token, ×1e18) for a sanity check. */
export type CurveState = { quote: string | null; quoteReserve: bigint; tokenReserve: bigint };

export const FOUR_MEME = {
  /** TokenManager2 on BSC: _tokenInfos(address) */
  manager: '0x5c952063c7fc8610ffdb798152d69f0b9550762b',
  tokenInfos: '0xe684626b',
};

/**
 * four.meme `_tokenInfos(token)`: base, quote, template, totalSupply, maxOffers, maxRaising, ?, offers, funds, lastPrice,
 * K, T, status. Constant product on virtual reserves: tokens T, quote K·1e18 / T. Null when it isn't a four.meme coin
 * or it has left the curve (no offers left: liquidity moved to PancakeSwap).
 */
export function fourMemeCurve(w: bigint[], token: string): CurveState | null {
  if (w.length < 12 || asAddress(w[0]) !== token.toLowerCase()) return null;
  const [offers, k, t] = [w[7], w[10], w[11]];
  if (offers === 0n || k === 0n || t === 0n) return null;
  return { quote: w[1] === 0n ? null : asAddress(w[1]), tokenReserve: t, quoteReserve: (k * 10n ** 18n) / t };
}

/**
 * A four.meme coin that finished its curve (status 3, every curve token sold) trades in a PancakeSwap v2 pool against
 * its quote token: that token's address, or null for BNB. Undefined while it is still on the curve, or not four.meme.
 */
export function fourMemeGraduated(w: bigint[], token: string): string | null | undefined {
  if (w.length < 13 || asAddress(w[0]) !== token.toLowerCase()) return undefined;
  if (w[12] !== 3n && w[7] !== 0n) return undefined;
  return w[1] === 0n ? null : asAddress(w[1]);
}

/** PancakeSwap v2 on BSC: factory getPair(tokenA, tokenB) → the pair, zero if none. */
export const PANCAKE_V2 = { factory: '0xca143ce32fe78f1f7019d7d551a6402fc5350c73', getPair: '0xe6a43905' };

export const FLAP = {
  /** the portal (a proxy, same ABI on both chains) */
  portal: { bsc: '0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0', robinhood: '0x26605f322f7ff986f381bb9a6e3f5dab0beaeb09' } as Record<string, string>,
  getTokenV5: '0x5c4bc504',
  /** V7 adds the tax rate [12] and the DEX pool [13] */
  getTokenV7: '0xf99abb9e',
};

/**
 * flap.sh `getTokenV5(token)`: status (1 tradable, 2 in duel, 3 killed, 4 on a DEX), reserve, circulatingSupply, price, version,
 * r, h, k, dexSupplyThresh, quoteToken. Constant product: quote Q = reserve + r, tokens X = 1e9·1e18 + h − circulating.
 */
export function flapCurve(w: bigint[]): (CurveState & { status: number }) | null {
  if (w.length < 10) return null;
  const status = Number(w[0]);
  if (status !== 1 && status !== 2 && status !== 4) return null;
  const tokenReserve = 10n ** 27n + w[6] - w[2];
  const quoteReserve = w[1] + w[5];
  if (tokenReserve <= 0n || quoteReserve <= 0n) return null;
  return { status, quote: w[9] === 0n ? null : asAddress(w[9]), quoteReserve, tokenReserve };
}

export const PONS = {
  /** on the token: curve() and launchFactory(); equal for Pons v3 (a Uniswap v4 pool with a hook), else a v2 curve */
  curve: '0x7165485d',
  launchFactory: '0x536dac9b',
  /** on a v2 curve: getReserves() → (virtual quote, tokens); isNativeQuote(); pairToken(); graduated() */
  getReserves: '0x0902f1ac',
  isNativeQuote: '0xdc08e094',
  pairToken: '0x3de35b79',
  graduated: '0xe7c2b772',
};

export const UNISWAP_V4 = {
  robinhood: {
    stateView: '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b',
    positionManager: '0x58daec3116aae6d93017baaea7749052e8a04fa7',
    poolManager: '0x8366a39cc670b4001a1121b8f6a443a643e40951',
  },
  /** PoolManager event Initialize(id indexed, currency0 indexed, currency1 indexed, fee, tickSpacing, hooks, …) */
  initializeTopic: '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438',
  /** how far back to look for a coin's pools: ~6 days of RH blocks (a coin older than that is listed) */
  initializeLookback: 5_000_000,
  /** StateView: getSlot0(bytes32) → (sqrtPriceX96, tick, protocolFee, lpFee); getLiquidity(bytes32) → L */
  getSlot0: '0xc815641c',
  getLiquidity: '0xfa6793d5',
  /** PositionManager: poolKeys(bytes25) → (currency0, currency1, fee, tickSpacing, hooks) */
  poolKeys: '0x86b6be7d',
} as const;

/**
 * A v4 pool's active range as constant-product virtual reserves (raw): reserve0 = L·2^96 / √P, reserve1 = L·√P / 2^96.
 * Oriented so `quote` is the other currency (address 0 = native ETH).
 */
export function v4Reserves(sqrtPriceX96: bigint, liquidity: bigint, currency0: string, currency1: string, token: string): CurveState | null {
  if (sqrtPriceX96 <= 0n || liquidity <= 0n) return null;
  const r0 = (liquidity << 96n) / sqrtPriceX96;
  const r1 = (liquidity * sqrtPriceX96) >> 96n;
  const t = token.toLowerCase();
  const native = (a: string) => (/^0x0{40}$/.test(a) ? null : a);
  if (currency1.toLowerCase() === t) return { quote: native(currency0.toLowerCase()), quoteReserve: r0, tokenReserve: r1 };
  if (currency0.toLowerCase() === t) return { quote: native(currency1.toLowerCase()), quoteReserve: r1, tokenReserve: r0 };
  return null;
}
