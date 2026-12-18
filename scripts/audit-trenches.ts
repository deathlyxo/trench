// Live audit: the shared price reader and picture lookup against GMGN's market cap, per chain and Trenches column
// (NewCreations = on a launchpad curve, Completing = almost bonded, Completed = migrated).
//
// 1. Open https://gmgn.ai/?chain=sol (or bsc, robinhood) and run this in the page console, then copy the output:
//      copy(JSON.stringify([...document.querySelectorAll('[data-testid="trench-token-card"]')].map((c) => {
//        const m = c.textContent.match(/\$([\d.]+)([KMB]?)/);
//        return { chain: c.dataset.trenchesTokenChain, page: c.dataset.trenchesTokenPage, addr: c.dataset.trenchesTokenAddress,
//          mc: m ? Number(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1) : null, at: Date.now() };
//      })))
// 2. Save it to a file and run: node scripts/audit-trenches.ts cards.json
//
// Per coin: our market cap and its ratio to GMGN's, the source, pool depth in the chain's coin, read time, and whether
// a picture was found (and how fast). "!" marks a gap over 10% (new coins move fast: recheck those on the token page),
// "!!" a coin with no price. GMGN's card shows the first dollar figure as market cap; a few cards show another figure
// first (seen: $0.76), so check "!" rows on the token page before calling them a bug.
import { readFileSync } from 'node:fs';
import { nativeUsd, readPrice } from '../supabase/functions/_shared/price.ts';
import { tokenImage } from '../supabase/functions/_shared/images.ts';

type Card = { chain: string; page: string; addr: string; mc: number | null; at: number };
const CHAIN: Record<string, 'solana' | 'bsc' | 'robinhood'> = { sol: 'solana', bsc: 'bsc', robinhood: 'robinhood' };

const cards = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as Card[];
await Promise.all(Object.values(CHAIN).map((c) => nativeUsd(c)));

// 4 coins at a time, like the panel's background reads: all at once gets the free RPCs and four.meme to refuse us
// (four.meme bans for 15 minutes), which shows as slow reads and missing pictures that real use doesn't have
const limit = <T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = [];
  let next = 0;
  return Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await f(items[i]!); }
  })).then(() => out);
};
const rows = await limit(cards, 4, async (c) => {
  const chain = CHAIN[c.chain] ?? 'solana';
  const address = chain === 'solana' ? c.addr : c.addr.toLowerCase();
  const t0 = Date.now();
  const r = await readPrice(chain, address).catch(() => null);
  const tPrice = Date.now() - t0;
  const t1 = Date.now();
  const img = await Promise.race([tokenImage(chain, address).catch(() => ''), new Promise<string>((res) => setTimeout(() => res('timeout'), 8000))]);
  return { c, chain, r, tPrice, img: img === 'timeout' ? 'TIMEOUT' : img ? 'ok' : 'NONE', tImg: Date.now() - t1 };
});

rows.sort((a, b) => a.chain.localeCompare(b.chain) || a.c.page.localeCompare(b.c.page));
for (const { c, chain, r, tPrice, img, tImg } of rows) {
  const ratio = r?.mcapUsd && c.mc ? r.mcapUsd / c.mc : null;
  const flag = ratio == null ? '!!' : Math.abs(Math.log(ratio)) > Math.log(1.1) ? '!' : '';
  console.log([
    flag.padEnd(2), chain.padEnd(9), c.page.padEnd(12), c.addr.slice(0, 10), String(c.mc).padStart(9),
    String(r?.mcapUsd ? Math.round(r.mcapUsd) : null).padStart(9), String(ratio?.toFixed(3) ?? null).padStart(6),
    (r?.source ?? 'none').padEnd(13), (r?.dex ?? '').padEnd(12), `depth=${r?.reserves ? +r.reserves.solReserve.toFixed(2) : null}`,
    r?.estimated ? 'est' : '', r?.drained ? 'DRAINED' : '', `lag=${Math.round((Date.now() - c.at) / 1000)}s`, `price=${tPrice}ms`, `img=${img} ${tImg}ms`,
  ].join(' '));
}
