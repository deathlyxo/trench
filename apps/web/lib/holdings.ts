// Live exit value of a held coin, on any chain: the same shared reader the extension prices with (price.ts: launchpad
// curves and pools read from the chain), so the site and the panel value a position alike. Display only: the server
// records every fill itself.
import { exitValueLamports } from '../../../supabase/functions/_shared/fill.ts';
import { readPrice, type Reading } from '../../../supabase/functions/_shared/price.ts';
import type { Chain } from './format';

export type { Reading };

/** The coin's live reading (null when no source prices it). EVM addresses are read in lower case, as the ledger stores them. */
export const readHolding = (chain: Chain, address: string): Promise<Reading | null> =>
  readPrice(chain, chain === 'solana' ? address : address.toLowerCase());

/**
 * What selling `atoms` would return now, in 1e9 units of the chain's coin (the ledger's unit on every chain), after
 * price impact and the coin's own tax. `decimals` is the token's as the ledger stored it (record-trade writes its atoms
 * with that, 9 when unknown). Null without pool depth.
 */
export function exitUnits(r: Reading | null, atoms: bigint, decimals: number | null): number | null {
  if (!r?.reserves) return null;
  const units = Number(exitValueLamports({ solReserve: r.reserves.solReserve, tokenReserve: r.reserves.tokenReserve, decimals: decimals ?? 9 }, atoms));
  return units * (1 - Math.min(0.99, (r.taxBps ?? 0) / 10_000));
}
