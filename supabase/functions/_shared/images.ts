// Coin pictures, shared by the extension (apps/extension/src/images.ts re-exports this) and the HQ site, so both show
// the same picture. DexScreener only has pictures for coins with a paid profile, so most new coins need these sources.
// Plain fetch and JSON: runs in the browser extension and on the site.
import { fromBase58, fromBase64, programAddress } from './solana.ts';

type Chain = 'solana' | 'bsc' | 'robinhood';
const GT_NETWORK: Record<Chain, string> = { solana: 'solana', bsc: 'bsc', robinhood: 'robinhood' };
// free HTTP endpoints that answer browsers and extensions (CORS *)
const RPC: Record<Chain, string> = {
  solana: 'https://solana-rpc.publicnode.com',
  bsc: 'https://bsc-rpc.publicnode.com',
  robinhood: 'https://rpc.mainnet.chain.robinhood.com',
};

const GATEWAY = 'https://4everland.io/ipfs/';

const BARE_CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{50,})$/; // launchpads that store just the IPFS id

/** ipfs.io is slow or unreachable on some networks (tested): serve IPFS content through a faster public gateway. */
export function viaGateway(u: string): string {
  if (BARE_CID.test(u)) return GATEWAY + u;
  const m = /^(?:ipfs:\/\/(?:ipfs\/)?|https:\/\/[^/]+\/ipfs\/)([A-Za-z0-9]{46,}.*)$/.exec(u);
  return m ? GATEWAY + m[1] : u;
}

/** A small resized copy (wsrv.nl, free image CDN): launchpad originals can be 450 KB+ and stall half-drawn. */
export function thumb(u: string): string {
  return u.startsWith('https://wsrv.nl/') ? u : `https://wsrv.nl/?url=${encodeURIComponent(u)}&w=96&h=96&fit=cover&output=webp`;
}

const httpsOnly = (u: unknown) => (typeof u === 'string' && (/^(https|ipfs):\/\//.test(u) || BARE_CID.test(u)) ? viaGateway(u) : '');

async function json(url: string, init?: RequestInit): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

/** GeckoTerminal's token picture (any chain; covers some coins DexScreener has none for). */
async function gecko(chain: Chain, address: string): Promise<string> {
  const d = await json(`https://api.geckoterminal.com/api/v2/networks/${GT_NETWORK[chain]}/tokens/${address}`).catch(() => null);
  const u = d?.data?.attributes?.image_url;
  return typeof u === 'string' && !u.endsWith('missing.png') ? httpsOnly(u) : '';
}

/** Solana: the mint's own Token-2022 metadata (new pump.fun coins) → its JSON's image. */
async function mintMetadata(address: string): Promise<string> {
  const info = await json(RPC.solana, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [address, { encoding: 'jsonParsed' }] }),
  });
  const ext = info?.result?.value?.data?.parsed?.info?.extensions;
  const uri = httpsOnly(Array.isArray(ext) ? ext.find((e) => e?.extension === 'tokenMetadata')?.state?.uri : '');
  return uri ? httpsOnly((await json(uri))?.image) : '';
}

const METAPLEX = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';

/** Solana: the coin's Metaplex metadata account (classic SPL coins: Meteora, Raydium LaunchLab, older pump.fun): name,
 * symbol and the uri of its JSON. Layout: key u8, update authority, mint, then three u32-length strings. */
async function metaplexRecord(address: string): Promise<{ name: string; symbol: string; uri: string } | null> {
  const pda = await programAddress([new TextEncoder().encode('metadata'), fromBase58(METAPLEX), fromBase58(address)], METAPLEX);
  const info = await json(RPC.solana, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [pda, { encoding: 'base64' }] }),
  });
  const b = info?.result?.value?.data?.[0] ? fromBase64(info.result.value.data[0]) : null;
  if (!b || b.length < 70) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 65;
  const str = () => {
    const len = view.getUint32(o, true);
    if (len > 400 || o + 4 + len > b.length) throw new Error('bad metadata');
    const v = new TextDecoder().decode(b.subarray(o + 4, o + 4 + len)).replace(/\0+$/, '').trim();
    o += 4 + len;
    return v;
  };
  return { name: str(), symbol: str(), uri: str() };
}

async function metaplex(address: string): Promise<string> {
  const uri = httpsOnly((await metaplexRecord(address))?.uri);
  return uri ? httpsOnly((await json(uri))?.image) : '';
}

/** Any chain: the picture on the coin's DexScreener listing (paid profiles and some launchpads). */
async function dexscreener(chain: Chain, address: string): Promise<string> {
  const pairs = await json(`https://api.dexscreener.com/tokens/v1/${chain}/${address}`);
  return Array.isArray(pairs) ? httpsOnly(pairs.find((p) => p?.info?.imageUrl)?.info?.imageUrl) : '';
}

/** The first source to find a picture wins (they are asked at once); '' once all have answered without one. */
function first(sources: Promise<string>[]): Promise<string> {
  return new Promise((resolve) => {
    let left = sources.length;
    for (const p of sources) {
      p.catch(() => '').then((u) => {
        if (u) resolve(u);
        else if (--left === 0) resolve('');
      });
    }
  });
}

/** Robinhood Chain: lift.fun's own coin record (its coins keep no picture on chain). */
async function lift(address: string): Promise<string> {
  const d = await json(`https://api.lift.fun/api/v1/tokens/${address}?chain=robinhood`);
  return httpsOnly(d?.image_url ?? d?.data?.image_url);
}

/** BSC: four.meme's own coin record (its fresh coins have no picture on DexScreener or GeckoTerminal yet). */
async function fourMeme(address: string): Promise<string> {
  const d = await json(`https://four.meme/meme-api/v1/private/token/get/v2?address=${address}`);
  return httpsOnly(d?.data?.image);
}

/** Decodes an ABI-encoded string return value ('0x' + offset, length, bytes); '' if it isn't one. */
export function abiString(hex: string): string {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (h.length < 128) return '';
  const off = parseInt(h.slice(0, 64), 16) * 2;
  const len = parseInt(h.slice(off, off + 64), 16);
  const body = h.slice(off + 64, off + 64 + len * 2);
  if (!(len > 0) || body.length !== len * 2) return '';
  return new TextDecoder().decode(Uint8Array.from(body.match(/../g)!, (b) => parseInt(b, 16)));
}

async function ethCallString(chain: Chain, to: string, selector: string): Promise<string> {
  const d = await json(RPC[chain], {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data: selector }, 'latest'] }),
  });
  return typeof d?.result === 'string' ? abiString(d.result) : '';
}

/** Launchpad coins that keep their picture in the contract: logo() (Pons on RH), imageURI() (Rialto on RH),
 * tokenURI()/metaURI() → JSON (flap.sh). */
async function onChain(chain: Chain, address: string): Promise<string> {
  if (chain === 'solana') return '';
  // logo(), imageURI(), tokenURI() (older flap.sh), metaURI() (newer flap.sh, a bare IPFS id), asked at once
  const [logoRaw, imageUri, tokenUri, metaUri] = await Promise.all(
    ['0xfb7f21eb', '0x135d088d', '0x3c130d90', '0x67605787'].map((sel) => ethCallString(chain, address, sel).catch(() => '')),
  );
  const logo = httpsOnly(logoRaw) || httpsOnly(imageUri);
  if (logo) return logo;
  const uri = tokenUri || metaUri;
  const m = /^data:application\/json;base64,(.+)$/.exec(uri);
  if (m) return httpsOnly(JSON.parse(atob(m[1]))?.image);
  return httpsOnly(uri) ? httpsOnly((await json(httpsOnly(uri)))?.image) : '';
}

async function jupiter(address: string): Promise<string> {
  const jup = await json(`https://lite-api.jup.ag/tokens/v2/search?query=${address}`);
  return Array.isArray(jup) ? httpsOnly(jup.find((t) => t?.id === address)?.icon) : '';
}

async function lookup(chain: Chain, address: string): Promise<string> {
  // every free source at once, first answer wins; GeckoTerminal last (its ~30 calls a minute are shared with pricing)
  const sources =
    chain === 'solana' ? [jupiter(address), mintMetadata(address), metaplex(address), dexscreener(chain, address)]
    : chain === 'bsc' ? [fourMeme(address), onChain(chain, address), dexscreener(chain, address)]
    : [onChain(chain, address), lift(address), dexscreener(chain, address)];
  return (await first(sources)) || gecko(chain, address);
}

/**
 * A coin's name and symbol from the chain, for coins no listing knows yet: Token-2022 metadata or Metaplex on Solana,
 * name() and symbol() on BSC / RH. Empty strings when the chain has none.
 */
export async function tokenNames(chain: Chain, address: string): Promise<{ name: string; symbol: string }> {
  if (chain !== 'solana') {
    const [name, symbol] = await Promise.all(['0x06fdde03', '0x95d89b41'].map((sel) => ethCallString(chain, address, sel).catch(() => '')));
    return { name, symbol };
  }
  const info = await json(RPC.solana, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [address, { encoding: 'jsonParsed' }] }),
  }).catch(() => null);
  const ext = info?.result?.value?.data?.parsed?.info?.extensions;
  const meta = Array.isArray(ext) ? ext.find((e) => e?.extension === 'tokenMetadata')?.state : null;
  if (meta?.symbol || meta?.name) return { name: String(meta.name ?? ''), symbol: String(meta.symbol ?? '') };
  const m = await metaplexRecord(address).catch(() => null);
  return { name: m?.name ?? '', symbol: m?.symbol ?? '' };
}

const pending = new Map<string, Promise<string>>();
const misses = new Map<string, number>();
/** Pictures found so far, for drawing without waiting (the extension keeps them across sessions). */
export const known = new Map<string, string>();
/** Called with each picture found, so a caller can keep it. */
export const onFound = { cb: (_key: string, _url: string) => {} };

/** How long to wait before looking again for a coin with no picture yet: 15 s, doubling to 5 min. */
export const retryAfter = (misses: number) => Math.min(15_000 * 2 ** Math.max(0, misses - 1), 5 * 60_000);

export function tokenImage(chain: Chain, address: string): Promise<string> {
  const key = `${chain}:${address}`;
  const have = known.get(key);
  if (have) return Promise.resolve(have);
  let p = pending.get(key);
  if (!p) {
    p = lookup(chain, address).catch(() => '').then((u) => {
      if (u) {
        known.set(key, u);
        misses.delete(key);
        onFound.cb(key, u);
      } else {
        // nothing yet (a slow or refused lookup, or a coin too new for any source): look again, less often each time
        const n = (misses.get(key) ?? 0) + 1;
        misses.set(key, n);
        setTimeout(() => pending.delete(key), retryAfter(n));
      }
      return u;
    });
    pending.set(key, p);
  }
  return p;
}
