// The shared reader (extension + server) on simulated DexScreener / GeckoTerminal answers, from the live cases.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPrice } from './price.ts';

const WETH_RH = '0x0bd7d308f8e1639fab988df18a8011f41eacad73';
const COIN = '0x0e0d2c89a5a019fe1cf762e5e33187631dacc21b';
const ETH_USD = 2000;

/** Answers by URL: the chain coin's stablecoin pair, then whatever the test gives for the coin. */
function serve(coinPairs: unknown[], gtPools: unknown[] = []) {
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url);
    const body = u.includes(`/tokens/v1/robinhood/${WETH_RH}`)
      ? [{ baseToken: { address: WETH_RH }, quoteToken: { symbol: 'USDC' }, priceUsd: String(ETH_USD), liquidity: { usd: 1e6 } }]
      : u.includes('dexscreener') ? coinPairs
      : u.includes('geckoterminal') ? { data: gtPools }
      : {};
    return new Response(JSON.stringify(body), { status: 200 });
  });
}
afterEach(() => vi.unstubAllGlobals());

const pair = (over: Record<string, unknown>) => ({
  dexId: 'uniswap', pairAddress: '0xpool', baseToken: { address: COIN }, quoteToken: { address: WETH_RH, symbol: 'WETH' },
  priceNative: '0.000001', priceUsd: '0.002', fdv: 2_000_000, marketCap: 2_000_000,
  liquidity: { usd: 400_000, base: 100_000_000, quote: 100 }, // 100 ETH for 100M tokens: 1e-6 ETH each
  ...over,
});

/** DexScreener lists nothing; GeckoTerminal names `pool` (or refuses); the chain answers for a v2 pool holding
 * `tokens` of the coin against `eth` ETH, with 1B supply and 18 decimals. */
function serveChainPool(coin: string, pool: string, tokens: bigint, eth: bigint, gecko: () => boolean = () => true, ds: unknown[] = []) {
  const word = (v: bigint) => '0x' + v.toString(16).padStart(64, '0');
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const u = String(url);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (u.includes(`/tokens/v1/robinhood/${WETH_RH}`)) return json([{ baseToken: { address: WETH_RH }, quoteToken: { symbol: 'USDC' }, priceUsd: String(ETH_USD), liquidity: { usd: 1e6 } }]);
    if (u.includes('dexscreener')) return json(ds); // by default it doesn't list it (like OLLIE's PumpSwap pool)
    if (u.includes('geckoterminal')) {
      return gecko()
        ? json({ data: [{ relationships: { base_token: { data: { id: `robinhood_${coin}` } }, dex: { data: { id: 'uniswap' } } }, attributes: { address: pool, base_token_price_usd: '0.002', reserve_in_usd: '400000', fdv_usd: '2000000', volume_usd: { h24: '1' } } }] })
        : json({ status: 429 }, 429);
    }
    const { params } = JSON.parse(String(init?.body));
    const { to, data } = params[0] as { to: string; data: string };
    const answer: Record<string, string> = {
      '0x0dfe1681': word(BigInt(coin)), '0xd21220a7': word(BigInt(WETH_RH)), '0x313ce567': word(18n),
      '0x18160ddd': word(10n ** 27n), '0x0902f1ac': word(tokens) + word(eth).slice(2),
    };
    return json({ result: to.toLowerCase() === pool || data !== '0x0902f1ac' ? answer[data] : null });
  });
}

describe('readPrice', () => {
  it('uses DexScreener when its price matches the reserves', async () => {
    serve([pair({})]);
    const r = (await readPrice('robinhood', COIN))!;
    expect(r.source).toBe('dexscreener');
    expect(r.mcapUsd).toBeCloseTo(2_000_000, 0);
    expect(r.reserves).toEqual({ solReserve: 100, tokenReserve: 100_000_000 });
  });

  it('corrects a DexScreener price that is off by a decimals factor', async () => {
    serve([pair({ priceNative: '0.000000000001', priceUsd: '0.000000002', fdv: 2, marketCap: 2 })]);
    const r = (await readPrice('robinhood', COIN))!;
    expect(r.mcapUsd).toBeCloseTo(2_000_000, -1);
    expect(r.priceUsd).toBeCloseTo(0.002, 9);
  });

  it('skips an emptied pool and takes GeckoTerminal\'s busiest pool, market cap from price x supply', async () => {
    const empty = pair({ liquidity: undefined, priceNative: '1e-10', priceUsd: '2e-7', fdv: 200, marketCap: 200 }); // supply still 1B
    serve([empty], [
      { relationships: { base_token: { data: { id: `robinhood_${COIN}` } }, dex: { data: { id: 'quiet-dex' } } },
        attributes: { address: '0xquiet', base_token_price_usd: '0.0001', base_token_price_native_currency: '0.00000005', reserve_in_usd: '50000', fdv_usd: '100000', volume_usd: { h24: '10' } } },
      { relationships: { base_token: { data: { id: `robinhood_${COIN}` } }, dex: { data: { id: 'busy-dex' } } },
        // GeckoTerminal's own market cap broken; its price is right
        attributes: { address: '0xbusy', base_token_price_usd: '0.0003', base_token_price_native_currency: '0.00000015', reserve_in_usd: '0.00001', market_cap_usd: '310000000', fdv_usd: '310000000', volume_usd: { h24: '90000' } } },
    ]);
    const r = (await readPrice('robinhood', COIN))!;
    expect(r.source).toBe('geckoterminal');
    expect(r.pair).toBe('0xbusy');
    expect(r.mcapUsd).toBeCloseTo(300_000, -2); // 0.0003 x 1B, not 310M
  });

  it('ignores the supply of a dead listing whose market cap DexScreener rounded to the cent', async () => {
    // live case (OLLIE): $0.02544 shown as $0.03 made the supply 1.179B instead of 1B, every market cap 18% high
    const coin = '0x5190000000000000000000000000000000000001'; // own coin: GeckoTerminal answers are cached per coin
    const dead = pair({ baseToken: { address: coin }, dexId: 'meteoradbc', liquidity: undefined, priceNative: '4.511e-13', priceUsd: '2.544e-11', fdv: 0.03, marketCap: 0.03 });
    serve([dead], [
      { relationships: { base_token: { data: { id: `robinhood_${coin}` } }, dex: { data: { id: 'live-dex' } } },
        attributes: { address: '0xlive', base_token_price_usd: '0.0000581', base_token_price_native_currency: '0.00000003', reserve_in_usd: '15000', fdv_usd: '58100', volume_usd: { h24: '90000' } } },
    ]);
    const r = (await readPrice('robinhood', coin))!;
    expect(r.mcapUsd).toBeCloseTo(58_100, -1); // 0.0000581 x 1B
  });

  it('keeps pricing a coin from its remembered pool once GeckoTerminal refuses to name it', async () => {
    const coin = '0x5190000000000000000000000000000000000002';
    const pool = '0x5190000000000000000000000000000000000003';
    let geckoUp = true;
    serveChainPool(coin, pool, 10n ** 26n, 10n ** 20n, () => geckoUp); // 100M coins against 100 ETH
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      expect((await readPrice('robinhood', coin))!.source).toBe('evm-pool');
      geckoUp = false;
      vi.setSystemTime(Date.now() + 6 * 60_000); // past the 5 min GeckoTerminal's last answer is kept
      const r = (await readPrice('robinhood', coin))!;
      expect(r.source).toBe('evm-pool');
      expect(r.pair).toBe(pool);
      expect(r.mcapUsd).toBeCloseTo(2_000_000, -2); // 1e-6 ETH x $2000 x 1B
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives no price for a drained pool, but keeps its reserves for fills', async () => {
    // live case (OLLIE after its rug): 0.0000008 SOL left against 7.6 tokens read as a "$6K" market cap
    const coin = '0x5190000000000000000000000000000000000004';
    const pool = '0x5190000000000000000000000000000000000005';
    serveChainPool(coin, pool, 10n * 10n ** 18n, 10n ** 13n); // 10 coins against 0.00001 ETH ($0.02)
    const r = (await readPrice('robinhood', coin))!;
    expect(r.source).toBe('evm-pool');
    expect(r.drained).toBe(true);
    expect(r.mcapUsd).toBe(0);
    expect(r.priceUsd).toBe(0);
    expect(r.reserves).toEqual({ solReserve: 0.00001, tokenReserve: 10 });
  });

  it('prices market cap on the chain\'s supply, not DexScreener\'s circulating guess', async () => {
    // live case (BSC): DexScreener counted 208M of a 1B coin (792M sat at 0x…dead), so every market cap was 4.8x low;
    // GMGN prices all 1B
    const coin = '0x5190000000000000000000000000000000000006';
    const pool = '0x5190000000000000000000000000000000000007';
    const listed = pair({ baseToken: { address: coin }, pairAddress: pool, fdv: 416_000, marketCap: 416_000 }); // 208M x $0.002
    serveChainPool(coin, pool, 10n ** 26n, 10n ** 20n, () => true, [listed]);
    const r = (await readPrice('robinhood', coin))!;
    expect(r.source).toBe('evm-pool');
    expect(r.mcapUsd).toBeCloseTo(2_000_000, -2); // $0.002 x 1B
  });
});

describe('v4Pool', () => {
  afterEach(() => vi.unstubAllGlobals());
  // Long.xyz pools: liquidity added by the launchpad's own contract, so PositionManager.poolKeys answers zeros
  const POOL = '0x795eb5a12575586ca1a3dfe100ca8a781685cd95e1dce9abceaf90f0abaa1eec';
  const word = (v: bigint) => v.toString(16).padStart(64, '0');
  function rpc() {
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const data: string = JSON.parse(String(init?.body)).params[0].data;
      const result = data.startsWith('0x86b6be7d') ? '0x' + word(0n).repeat(5) // poolKeys: unknown pool
        : data.startsWith('0x313ce567') ? '0x' + word(18n) // decimals
        : data.startsWith('0xc815641c') ? '0x' + word(747848299030543428786048498154675n) + word(0n).repeat(3)
        : data.startsWith('0xfa6793d5') ? '0x' + word(41100000000000000000000n)
        : '0x';
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
  }

  it('prices a pool PositionManager has no record of from the listing\'s two tokens', async () => {
    const { v4Pool } = await import('./price.ts');
    rpc();
    expect(await v4Pool('robinhood', POOL, COIN, ETH_USD, 1e9)).toBeNull();
    const r = await v4Pool('robinhood', POOL, COIN, ETH_USD, 1e9, [COIN, WETH_RH]);
    expect(r?.dex).toBe('uniswap-v4');
    expect(r!.priceUsd).toBeGreaterThan(0);
    expect(r!.mcapUsd).toBeCloseTo(r!.priceUsd * 1e9, -1);
  });
});

describe('unlisted Uniswap v4 coins (RH)', () => {
  // a fresh graduate DexScreener doesn't list yet: its pools come from the PoolManager's Initialize events. The launch
  // pool is the oldest; a later spam pool holds almost nothing and must not win.
  const FRESH = '0x7e57000000000000000000000000000000000001'; // its own coin: the reader caches per coin
  const REAL = '0x' + '11'.repeat(32);
  const SPAM = '0x' + '22'.repeat(32);
  const topic = (v: string) => '0x' + v.slice(2).toLowerCase().padStart(64, '0');
  const word = (v: bigint) => v.toString(16).padStart(64, '0');

  it('reads every pool the events name and keeps the deepest', async () => {
    const { readPrice } = await import('./price.ts');
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const u = String(url);
      const json = (b: unknown) => new Response(JSON.stringify(b));
      if (u.includes(`/tokens/v1/robinhood/${WETH_RH}`)) return json([{ baseToken: { address: WETH_RH }, quoteToken: { symbol: 'USDC' }, priceUsd: String(ETH_USD), liquidity: { usd: 1e6 } }]);
      if (u.includes('dexscreener')) return json([]);
      if (!init?.body) return json({}); // GeckoTerminal, lift.fun: nothing
      const { method, params } = JSON.parse(String(init.body));
      if (method === 'eth_blockNumber') return json({ result: '0x6000000' });
      if (method === 'eth_getLogs') {
        // the coin as currency1 against native ETH: spam (newer) listed first, the real pool (older) second
        return json({ result: params[0].topics.length === 3 ? [] : [
          { topics: ['0x', SPAM, topic('0x0'), topic(FRESH)], blockNumber: '0x5f00002' },
          { topics: ['0x', REAL, topic('0x0'), topic(FRESH)], blockNumber: '0x5f00001' },
        ] });
      }
      const data: string = params[0].data;
      const id = data.slice(10);
      const result = data.startsWith('0x18160ddd') ? '0x' + word(10n ** 27n) // totalSupply: 1B
        : data.startsWith('0x313ce567') ? '0x' + word(18n)
        : data.startsWith('0xc815641c') ? '0x' + word(747848299030543428786048498154675n) + word(0n).repeat(3)
        : data.startsWith('0xfa6793d5') ? '0x' + word(id === REAL.slice(2) ? 41100000000000000000000n : 4110000000000000000n)
        : '0x';
      return json({ result });
    });
    const r = await readPrice('robinhood', FRESH, { pairs: [] });
    expect(r?.dex).toBe('uniswap-v4');
    expect(r?.pair).toBe(REAL);
  });
});
