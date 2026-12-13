// Talks to Supabase (auth, own rows via RLS, place-order) and DexScreener (display prices only).
import { createClient } from '@supabase/supabase-js';
import { fetchMarket } from '../../../supabase/functions/_shared/market.ts';
import { mintFromPairsResponse } from './coach.ts';

declare const __SUPABASE_URL__: string;
declare const __SUPABASE_ANON_KEY__: string;

export const configured = Boolean(__SUPABASE_URL__ && __SUPABASE_ANON_KEY__);

// Session lives in chrome.storage.local: private to the extension, survives browser restarts.
const storage = {
  getItem: async (k: string) => ((await chrome.storage.local.get(k)) as Record<string, string | undefined>)[k] ?? null,
  setItem: (k: string, v: string) => chrome.storage.local.set({ [k]: v }),
  removeItem: (k: string) => chrome.storage.local.remove(k),
};

export const supabase = configured
  ? createClient(__SUPABASE_URL__, __SUPABASE_ANON_KEY__, {
      auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    })
  : null;

export type Account = { id: string; kind: 'practice' | 'ranked'; cash: string };
export type Position = { qty_atoms: string; cost_lamports: string; realised_lamports: string };
export type TokenRow = { decimals: number | null; safety: { sell_blocked?: boolean; mint_authority?: boolean; freeze_authority?: boolean } | null };

export { fetchMarket };

/** DexScreener URLs may hold a pair address; turn any address into the token mint. */
export async function resolveMint(address: string): Promise<string | null> {
  const market = await fetchMarket(address);
  if (market) return address; // it's a token with a SOL pool
  const res = await fetch(`https://api.dexscreener.com/latest/dex/pairs/solana/${address}`, { signal: AbortSignal.timeout(3000) });
  return res.ok ? mintFromPairsResponse(await res.json(), address) : null;
}

export async function loadAccount(): Promise<Account | null> {
  const { data, error } = await supabase!
    .from('accounts')
    .select('id, kind, cash::text')
    .eq('chain', 'solana')
    .eq('kind', 'practice')
    .maybeSingle();
  if (error) throw error;
  return data as Account | null;
}

export async function openPracticeAccount(): Promise<Account> {
  const { data, error } = await supabase!.rpc('open_practice_account');
  if (error) throw error;
  return { ...(data as Account), cash: String((data as Account).cash) };
}

export async function loadToken(mint: string): Promise<TokenRow | null> {
  const { data } = await supabase!.from('tokens').select('decimals, safety').eq('chain', 'solana').eq('address', mint).maybeSingle();
  return data as TokenRow | null;
}

export async function loadPosition(accountId: string, mint: string): Promise<Position | null> {
  const { data, error } = await supabase!
    .from('positions')
    .select('qty_atoms::text, cost_lamports::text, realised_lamports::text, tokens!inner(address)')
    .eq('account_id', accountId)
    .eq('tokens.address', mint)
    .maybeSingle();
  if (error) throw error;
  return data as Position | null;
}

export type OrderBody = {
  account_id: string;
  chain: 'solana';
  address: string;
  side: 'buy' | 'sell';
  amount: string;
  speed: 'normal' | 'fast' | 'turbo';
  max_slippage_bps: number;
  idempotency_key: string;
};

export async function placeOrder(body: OrderBody): Promise<Record<string, unknown>> {
  const { data, error } = await supabase!.functions.invoke('place-order', { body });
  if (error) {
    // FunctionsHttpError carries the response; surface the server's message, not a generic one
    const detail = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(detail?.error ?? error.message);
  }
  return (data as { trade: Record<string, unknown> }).trade;
}
