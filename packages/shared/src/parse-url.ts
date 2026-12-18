// Reads which token a supported page is showing, from its URL only (we never read the page's DOM or prices).

export type Chain = 'solana' | 'bsc' | 'robinhood';
export type Site = 'axiom' | 'gmgn' | 'padre' | 'dexscreener';

export type PageToken = {
  site: Site;
  /** 'evm': an EVM address on a page that doesn't say which chain; resolve it by looking it up on each EVM chain. */
  chain: Chain | 'evm';
  address: string;
  /** 'pair_or_token': the path may hold a pair (pool) address; resolve it to the token via the DexScreener API. */
  kind: 'token' | 'pair_or_token';
};

export const CHAINS: readonly Chain[] = ['solana', 'bsc', 'robinhood'];
export const EVM_CHAINS: readonly Chain[] = ['bsc', 'robinhood'];

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
// Uniswap v4 pools (used on Robinhood Chain) are identified by a 32-byte pool id, not a 20-byte address.
const EVM_POOL_ID = /^0x[0-9a-fA-F]{64}$/;

const GMGN_CHAINS: Record<string, Chain> = { sol: 'solana', bsc: 'bsc', robinhood: 'robinhood', rh: 'robinhood', hood: 'robinhood' };
const DEXSCREENER_CHAINS: Record<string, Chain> = { solana: 'solana', bsc: 'bsc', robinhood: 'robinhood' };
const PADRE_CHAINS: Record<string, Chain> = { sol: 'solana', solana: 'solana', bsc: 'bsc', bnb: 'bsc', robinhood: 'robinhood', rh: 'robinhood' };
const AXIOM_CHAINS: Record<string, Chain> ={ sol: 'solana', solana: 'solana', bnb: 'bsc', bsc: 'bsc', robinhood: 'robinhood', rh: 'robinhood' };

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

  if (host === 'axiom.trade') {
    // /meme/<pairAddress>  (optionally ?chain=sol|bnb), /t/<token> and /token/<token>
    const [section, address] = parts;
    if (!address || !['meme', 't', 'token'].includes(section ?? '')) return null;
    const hinted = AXIOM_CHAINS[(url.searchParams.get('chain') ?? '').toLowerCase()];
    const chain = hinted ?? (SOLANA_ADDRESS.test(address) ? 'solana' : 'evm');
    return token('axiom', chain, address, section === 'meme' ? 'pair_or_token' : 'token');
  }

  if (host === 'gmgn.ai') {
    // /sol/token/<mint>  or referral form /sol/token/<inviteCode>_<mint>
    const [chainSlug, kind, last] = parts;
    const chain = GMGN_CHAINS[chainSlug ?? ''];
    if (!chain || kind !== 'token' || !last) return null;
    return token('gmgn', chain, last.split('_').pop()!, 'token');
  }

  if (host === 'trade.padre.gg') {
    // Padre (pump.fun's terminal): /trade/<solana|bsc|robinhood>/<token contract> (confirmed on live pages, 18 Dec 2026)
    const [section, chainSlug, routedAddress] = parts;
    const routed = section === 'trade' ? PADRE_CHAINS[(chainSlug ?? '').toLowerCase()] : undefined;
    if (routed && routedAddress) return token('padre', routed, routedAddress, 'token');
    // other shapes (older links, query forms): the first Solana or EVM address in the path, then the query; a chain word
    // if the URL has one, else the address format
    const candidates = [...parts, ...url.searchParams.values()];
    const address = candidates.find((p) => SOLANA_ADDRESS.test(p) || EVM_ADDRESS.test(p) || EVM_POOL_ID.test(p));
    if (!address) return null;
    const hinted = candidates.map((p) => PADRE_CHAINS[p.toLowerCase()]).find(Boolean);
    const chain = SOLANA_ADDRESS.test(address) ? 'solana' : hinted && hinted !== 'solana' ? hinted : 'evm';
    return token('padre', chain, address, 'pair_or_token');
  }

  if (host === 'dexscreener.com') {
    // /<chain>/<pairOrToken>
    const chain = DEXSCREENER_CHAINS[parts[0] ?? ''];
    if (!chain || !parts[1]) return null;
    return token('dexscreener', chain, parts[1], 'pair_or_token');
  }

  return null;
}

function token(site: Site, chain: Chain | 'evm', address: string, kind: PageToken['kind']): PageToken | null {
  if (chain === 'solana') return SOLANA_ADDRESS.test(address) ? { site, chain, address, kind } : null;
  const valid = EVM_ADDRESS.test(address) || (kind === 'pair_or_token' && EVM_POOL_ID.test(address));
  return valid ? { site, chain, address: address.toLowerCase(), kind } : null;
}
