import { afterEach, describe, expect, it, vi } from 'vitest';
// no server in tests: the chain-computed stats are unavailable, so the card uses RugCheck / GoPlus (as when offline)
vi.mock('./api.ts', () => ({ supabase: null }));
import { tokenSafety } from './safety.ts';

const POOL = 'FGsp5jjxcVCE5aGEMvN2dLEqj7GRewpF2MJVJjJark3i';

function serve(byHost: Record<string, unknown>) {
  vi.stubGlobal('fetch', async (url: string) => {
    const host = new URL(String(url)).hostname;
    return new Response(JSON.stringify(byHost[host] ?? {}), { status: 200 });
  });
}
afterEach(() => vi.unstubAllGlobals());

const value = (stats: { label: string; value: string; health: string }[], label: string) => stats.find((s) => s.label === label);

describe('tokenSafety', () => {
  it('SOL: leaves the pool out of Top 10, flags insiders, reads authorities and LP', async () => {
    serve({
      'api.rugcheck.xyz': {
        token: { supply: 1_000_000_000_000_000 }, creatorBalance: 60_000_000_000_000, totalHolders: 315,
        mintAuthority: null, freezeAuthority: 'Abc', transferFee: { pct: 0 },
        markets: [{ pubkey: POOL, lp: { lpLockedPct: 100 } }], knownAccounts: {},
        topHolders: [
          { owner: POOL, address: 'v', pct: 87.3, insider: false }, // the pool: not a holder
          { owner: 'AkCr1AoAvEK7jBZyW6TsMaXtxGLQGZsjnzdjpQUmGH3h', address: 'a1', pct: 4.6, insider: true },
          { owner: 'FhkqwQBf1vagrUZBb2mJMnTroJ449ekn7trNmFdhrEvS', address: 'b1', pct: 2.65, insider: false },
          { owner: '7Qa4rFnNooKdbVz2zE6aXZJjvZKbm8b5rNUg3NHySqyt', address: 'x', pct: 0, insider: false },
        ],
      },
      'api.dexscreener.com': { orders: [{ status: 'approved' }] },
    });
    const card = tokenSafety('solana', 'Sol1111111111111111111111111111111111111aaa');
    const s = await card.full;
    expect(await card.early).toEqual(s); // no live stats in tests: the early card is already complete
    expect(value(s, 'Top 10')).toMatchObject({ value: '7.25%', health: 'good' });
    expect(value(s, 'Dev')).toMatchObject({ value: '6.00%', health: 'bad' }); // 6% of supply: over 5%
    expect(value(s, 'Holders')).toMatchObject({ value: '315', health: 'neutral' });
    expect(value(s, 'Insiders')).toMatchObject({ value: '4.60%', health: 'good' });
    expect(value(s, 'Mint auth')).toMatchObject({ value: 'No', health: 'good' });
    expect(value(s, 'Freeze auth')).toMatchObject({ value: 'Yes', health: 'bad' });
    expect(value(s, 'LP burned')).toMatchObject({ value: '100.0%', health: 'good' });
    expect(value(s, 'Dex Paid')).toMatchObject({ value: 'Paid', health: 'good' });
  });

  it('BSC: top holders without the pool, tax and honeypot from GoPlus', async () => {
    serve({
      'api.gopluslabs.io': { result: { '0xcoin': {
        holder_count: '2210', creator_percent: '0.01', buy_tax: '0', sell_tax: '0.1', is_honeypot: '1', is_mintable: '0',
        holders: [{ address: '0xPOOL', percent: '0.4' }, { address: '0xcurve', percent: '0.2', is_contract: 1 }, { address: '0xa', percent: '0.15' }, { address: '0xb', percent: '0.1' }],
        lp_holders: [{ address: '0x000000000000000000000000000000000000dead', percent: '1' }],
      } } },
      'api.dexscreener.com': { orders: [] },
    });
    const s = await tokenSafety('bsc', '0xcoin', ['0xpool']).full;
    expect(value(s, 'Top 10')).toMatchObject({ value: '25.0%', health: 'bad' }); // 25%: over 20%
    expect(value(s, 'Tax')).toMatchObject({ value: '10.0%', health: 'bad' });
    expect(value(s, 'Honeypot')).toMatchObject({ value: 'Yes', health: 'bad' });
    expect(value(s, 'LP burned')).toMatchObject({ value: '100.0%', health: 'good' });
    expect(value(s, 'Dex Paid')).toMatchObject({ value: 'Unpaid', health: 'bad' });
  });

  it('BSC / RH: what GoPlus does not know yet shows "–", not 0 or "No"', async () => {
    // a fresh coin: no record at all; a v4 coin: every listed holder is a contract and LP shares are not counted
    serve({ 'api.gopluslabs.io': { result: {} }, 'api.dexscreener.com': { orders: [] } });
    const fresh = await tokenSafety('bsc', '0xnew', []).full;
    for (const label of ['Top 10', 'Dev', 'Holders', 'Honeypot', 'Mintable', 'Tax']) expect(value(fresh, label)).toMatchObject({ value: '–', health: 'neutral' });
    serve({
      'api.gopluslabs.io': { result: { '0xv4': {
        holder_count: '6', creator_percent: '0', buy_tax: '0', sell_tax: '0', is_honeypot: '0', is_mintable: '0',
        holders: [{ address: '0xhook', percent: '0.9', is_contract: 1 }], lp_holders: [{ address: '0xposm', percent: '1', NFT_list: [{ NFT_id: '7' }] }],
      } } },
      'api.dexscreener.com': { orders: [] },
    });
    const v4 = await tokenSafety('robinhood', '0xv4', []).full;
    expect(value(v4, 'Top 10')).toMatchObject({ value: '–' });
    expect(value(v4, 'Holders')).toMatchObject({ value: '6' });
    expect(value(v4, 'LP burned')).toBeUndefined();
  });
});
