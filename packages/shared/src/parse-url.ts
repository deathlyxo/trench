// Reads which token a supported page is showing, from its URL only (we never read the page's DOM or prices).

export type Chain = 'solana' | 'bsc';
export type Site = 'gmgn' | 'pumpfun' | 'dexscreener';

export type PageToken = {
  site: Site;
  chain: Chain;
  address: string;
  /** 'pair_or_token': DexScreener paths usually hold a pair address; resolve it to the token via the DexScreener API. */
  kind: 'token' | 'pair_or_token';
};

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const GMGN_CHAINS: Record<string, Chain> = { sol: 'solana', bsc: 'bsc' };
const DEXSCREENER_CHAINS: Record<string, Chain> = { solana: 'solana', bsc: 'bsc' };

// shortcut: patterns are hard-coded; move them to a remote JSON config once a site changes its URLs in production.
export function parsePageUrl(rawUrl: string): PageToken | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);

  if (host === 'gmgn.ai') {
    // /sol/token/<mint>  or referral form /sol/token/<inviteCode>_<mint>
    const [chainSlug, kind, last] = parts;
    const chain = GMGN_CHAINS[chainSlug ?? ''];
    if (!chain || kind !== 'token' || !last) return null;
    return token('gmgn', chain, last.split('_').pop()!, 'token');
  }

  if (host === 'pump.fun') {
    // /coin/<mint>  (older links: /<mint>)
    const mint = parts[0] === 'coin' ? parts[1] : parts.length === 1 ? parts[0] : undefined;
    return mint ? token('pumpfun', 'solana', mint, 'token') : null;
  }

  if (host === 'dexscreener.com') {
    // /<chain>/<pairOrToken>
    const chain = DEXSCREENER_CHAINS[parts[0] ?? ''];
    if (!chain || !parts[1]) return null;
    return token('dexscreener', chain, parts[1], 'pair_or_token');
  }

  return null;
}

function token(site: Site, chain: Chain, address: string, kind: PageToken['kind']): PageToken | null {
  const valid = chain === 'solana' ? SOLANA_ADDRESS.test(address) : EVM_ADDRESS.test(address);
  return valid ? { site, chain, address: chain === 'bsc' ? address.toLowerCase() : address, kind } : null;
}
