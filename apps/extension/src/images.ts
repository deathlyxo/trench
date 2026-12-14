// Coin pictures when DexScreener has none (it only has them for coins with a paid profile, so most new coins).
import type { Chain } from '@trench/shared';
import { CHAINS } from './chains.ts';

const GATEWAY = 'https://4everland.io/ipfs/';

/** ipfs.io is slow or unreachable on some networks (tested): serve IPFS content through a faster public gateway. */
export function viaGateway(u: string): string {
  const m = /^(?:ipfs:\/\/(?:ipfs\/)?|https:\/\/[^/]+\/ipfs\/)([A-Za-z0-9]{46,}.*)$/.exec(u);
  return m ? GATEWAY + m[1] : u;
}

const httpsOnly = (u: unknown) => (typeof u === 'string' && /^(https|ipfs):\/\//.test(u) ? viaGateway(u) : '');

async function json(url: string, init?: RequestInit): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

/** Solana: Jupiter's token list, else the mint's own Token-2022 metadata (new pump.fun coins) → its JSON's image. */
async function lookup(chain: Chain, address: string): Promise<string> {
  // shortcut: no free picture source for BSC/RH coins beyond DexScreener yet; add one when found
  if (chain !== 'solana') return '';
  const jup = await json(`https://lite-api.jup.ag/tokens/v2/search?query=${address}`).catch(() => null);
  const icon = Array.isArray(jup) ? httpsOnly(jup.find((t) => t?.id === address)?.icon) : '';
  if (icon) return icon;
  const info = await json(CHAINS.solana.rpcHttp!, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [address, { encoding: 'jsonParsed' }] }),
  });
  const ext = info?.result?.value?.data?.parsed?.info?.extensions;
  const uri = httpsOnly(Array.isArray(ext) ? ext.find((e) => e?.extension === 'tokenMetadata')?.state?.uri : '');
  if (!uri) return '';
  return httpsOnly((await json(uri))?.image);
}

const pending = new Map<string, Promise<string>>();
/** Pictures found so far this session, for drawing without waiting. */
export const known = new Map<string, string>();

export function tokenImage(chain: Chain, address: string): Promise<string> {
  const key = `${chain}:${address}`;
  let p = pending.get(key);
  if (!p) {
    p = lookup(chain, address).catch(() => '').then((u) => {
      if (u) known.set(key, u);
      else setTimeout(() => pending.delete(key), 60_000); // a brand-new coin may get a picture soon: try again later
      return u;
    });
    pending.set(key, p);
  }
  return p;
}
