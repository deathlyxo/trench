// Pure decoders for on-chain pool state (no I/O; tested in pools.test.ts). Layouts were read off live accounts:
// - pump.fun bonding curve (program 6EF8…F6P): u64 virtual token reserves @8, virtual SOL reserves @16, complete @48
// - PumpSwap pool (program pAMM…EA): base mint @43, quote mint @75, base vault @139, quote vault @171, and a
//   virtual quote reserve u64 @245 that is added to the quote vault (without it the price is ~30% off real trades)
// - Uniswap/PancakeSwap v2 pair: getReserves() → reserve0, reserve1 (uint112 each, 32-byte words)
import type { Market, Tick } from './market.ts';

import type { Reserves } from '../../../supabase/functions/_shared/solana.ts';
import { MIN_POOL_USD } from '../../../supabase/functions/_shared/price.ts';
export {
  PUMP_PROGRAM, base58, decodePumpCurve, decodePumpSwapPool, fromBase58, fromBase64, isOnCurve, programAddress, pumpCurveAddress, pumpSwapReserves,
  type PumpSwapPool, type Reserves, type VaultAmount,
} from '../../../supabase/functions/_shared/solana.ts';

/** Decodes a v2 getReserves() / Sync payload into the two reserves. */
export function decodeV2Reserves(hex: string): [bigint, bigint] | null {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (h.length < 128) return null;
  return [BigInt('0x' + h.slice(0, 64)), BigInt('0x' + h.slice(64, 128))];
}

/** Decodes an ABI-encoded address or uint returned by eth_call. */
export const decodeAddress = (hex: string) => ('0x' + hex.slice(-40)).toLowerCase();
export const decodeUint = (hex: string) => Number(BigInt(hex));

/**
 * A live tick from exact reserves. Market cap = price × supply, with supply taken from the API market
 * (mcap ÷ price), which doesn't change between trades.
 */
export function tickFromReserves(r: Reserves, api: Pick<Market, 'priceUsd' | 'nativeUsd' | 'context'>, now = Date.now()): Tick | null {
  const mcap = api.context.mcap_usd ?? 0;
  if (!(api.priceUsd > 0) || !(mcap > 0) || !(api.nativeUsd > 0)) return null;
  if (r.solReserve * api.nativeUsd < MIN_POOL_USD) return null; // drained: its price is dust; the next read marks it
  const priceUsd = (r.solReserve / r.tokenReserve) * api.nativeUsd;
  if (!(priceUsd > 0)) return null;
  return { mcapUsd: priceUsd * (mcap / api.priceUsd), priceUsd, ts: now, source: 'chain', pool: r };
}
