// The HQ site's Supabase project: the extension signs in through the site (/connect hands it a one-time pass, no
// second email), and sends each fill to record-trade so it shows on the user's profile. Trades are filled locally
// either way; the server checks each one before recording it.
import { createClient, type Session } from '@supabase/supabase-js';
import * as images from './images.ts';
import { filledMcap, type Trade } from './ledger.ts';

declare const __SUPABASE_URL__: string;
declare const __SUPABASE_ANON_KEY__: string;
declare const __SITE_URL__: string;

export const configured = Boolean(__SUPABASE_URL__ && __SUPABASE_ANON_KEY__);
export const SITE_URL = __SITE_URL__;

// Session lives in chrome.storage.local: private to the extension, shared by the panel and the background.
const storage = {
  getItem: async (k: string) => ((await chrome.storage.local.get(k)) as Record<string, string | undefined>)[k] ?? null,
  setItem: (k: string, v: string) => chrome.storage.local.set({ [k]: v }),
  removeItem: (k: string) => chrome.storage.local.remove(k),
};

export const supabase = configured
  ? createClient(__SUPABASE_URL__, __SUPABASE_ANON_KEY__, {
      // the panel and the background share this session: no refresh timers in either, getSession() refreshes when due
      auth: { storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
    })
  : null;

export async function session(): Promise<Session | null> {
  return supabase ? (await supabase.auth.getSession()).data.session : null;
}

/** Redeems the one-time pass from the site's /connect page (supabase/functions/link-extension). */
export async function redeemLink(tokenHash: string) {
  const { error } = await supabase!.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' });
  if (error) throw error;
}

/**
 * Signs this extension out only (the site stays signed in), and always forgets the session here: supabase-js keeps it
 * when the server call fails, which left the panel signed in.
 */
export async function signOut() {
  await supabase!.auth.signOut({ scope: 'local' }).catch(() => {});
  const keys = Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith('sb-'));
  if (keys.length) await chrome.storage.local.remove(keys);
}

/** Wallet reset: deletes the signed-in user's practice accounts on the site too (trades, positions, profile stats). */
export async function resetProfile() {
  const { error } = await supabase!.rpc('reset_practice');
  if (error) throw error;
}

/** The signed-in user's public handle, or null until they pick one on the site. */
export async function myHandle(): Promise<string | null> {
  const s = await session();
  if (!s) return null;
  const { data } = await supabase!.from('profiles').select('handle').eq('user_id', s.user.id).maybeSingle();
  return (data?.handle as string | undefined) ?? null;
}

/** What record-trade needs from a filled trade (see supabase/functions/_shared/verify.ts). */
export function syncBody(t: Trade) {
  return {
    key: t.id,
    chain: t.chain,
    address: t.address,
    side: t.side,
    // a sell's proceeds after fees, signed: a sell into a drained pool can return less than its fees
    native: t.side === 'buy' ? -t.cashDelta : t.cashDelta,
    qty: Math.abs(t.qtyDelta),
    fee: t.platformFee + t.networkFee,
    mcapUsd: t.mcapUsd,
    // where it actually filled (price impact and coin tax in), shown on the profile as the entry / exit
    fillMcapUsd: filledMcap(t) ?? undefined,
    at: t.ts,
    // a PumpSwap pool the server can read on chain (DexScreener often doesn't list migrated pools)
    pool: t.dex === 'pumpswap' ? t.pair : undefined,
    // the picture the panel shows (found by the shared lookup), so the site shows the same one
    image: images.known.get(`${t.chain}:${t.address}`) || t.image || undefined,
    symbol: t.symbol,
    name: t.name,
  };
}

export type SyncResult = { ok: true } | { ok: false; error: string; retry: boolean };

export async function recordTrade(t: Trade): Promise<SyncResult> {
  const { error } = await supabase!.functions.invoke('record-trade', { body: syncBody(t) });
  if (!error) return { ok: true };
  const res = (error as { context?: Response }).context;
  const detail = await res?.json?.().catch(() => null);
  const status = res?.status ?? 0;
  // network trouble, rate limits and server errors may pass on a retry; a refused trade won't
  return { ok: false, error: detail?.error ?? 'network', retry: !status || status === 429 || status >= 500 };
}
