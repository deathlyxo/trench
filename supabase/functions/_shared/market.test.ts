import { describe, expect, it } from 'vitest';
import { marketFromDexScreener, mintSafetyFromRpc } from './market.ts';
import { parseOrder } from './order.ts';

const MINT = 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump';
const WSOL = 'So11111111111111111111111111111111111111112';
const pair = (over: object = {}) => ({
  dexId: 'pumpswap',
  pairAddress: 'Pair111111111111111111111111111111111111111',
  baseToken: { address: MINT, symbol: 'TRENCH', name: 'Trench Coin' },
  quoteToken: { address: WSOL },
  priceUsd: '0.00007',
  liquidity: { usd: 20000, base: 300000000, quote: 50 },
  marketCap: 70000,
  pairCreatedAt: 1_000_000,
  priceChange: { m5: 12.5, h1: 140 },
  txns: { m5: { buys: 40, sells: 12 } },
  volume: { h1: 52000 },
  ...over,
});

describe('marketFromDexScreener', () => {
  it('picks the deepest SOL pool for the token and builds context', () => {
    const m = marketFromDexScreener(
      [pair({ liquidity: { usd: 5000, base: 1e8, quote: 10 } }), pair()],
      MINT,
      1_060_000,
    );
    expect(m?.pool).toEqual({ solReserve: 50, tokenReserve: 300000000 });
    expect(m?.context).toMatchObject({ mcap_usd: 70000, liq_usd: 20000, age_s: 60, chg_h1_pct: 140, buys_m5: 40 });
  });

  it('derives pump.fun bonding-curve reserves from price (DexScreener sends no liquidity there)', () => {
    // live shape seen 2026-12-13: dexId pumpfun, no liquidity field
    const curve = pair({ dexId: 'pumpfun', liquidity: undefined, priceNative: '0.00000003181', priceUsd: '0.000001825' });
    const m = marketFromDexScreener([curve], MINT)!;
    expect(m.pool.solReserve).toBeCloseTo(32, 1); // 30 virtual + ~2 real SOL
    expect(m.pool.solReserve * m.pool.tokenReserve).toBeCloseTo(30 * 1_073_000_000, -3);
    expect(m.pool.solReserve / m.pool.tokenReserve).toBeCloseTo(0.00000003181, 12);
    expect(m.context.liq_usd).toBeCloseTo(2 * 2.0 * (0.000001825 / 0.00000003181), -1);
    // other launchpads without liquidity are still skipped until we model their curves
    expect(marketFromDexScreener([pair({ dexId: 'meteoradbc', liquidity: undefined, priceNative: '1e-8' })], MINT)).toBeNull();
  });

  it('ignores other tokens, non-SOL quotes, empty pools and garbage', () => {
    expect(marketFromDexScreener([pair({ baseToken: { address: WSOL } })], MINT)).toBeNull();
    expect(marketFromDexScreener([pair({ quoteToken: { address: 'USDC' } })], MINT)).toBeNull();
    expect(marketFromDexScreener([pair({ liquidity: { usd: 0, base: 0, quote: 0 } })], MINT)).toBeNull();
    expect(marketFromDexScreener({ pairs: [] }, MINT)).toBeNull();
    expect(marketFromDexScreener([null, 'x', 7], MINT)).toBeNull();
  });

  it('truncates attacker-controlled names', () => {
    const m = marketFromDexScreener([pair({ baseToken: { address: MINT, symbol: 'X'.repeat(500), name: '<img src=x>'.repeat(50) } })], MINT);
    expect(m!.symbol.length).toBe(32);
    expect(m!.name.length).toBe(64);
  });
});

describe('mintSafetyFromRpc', () => {
  const mint = (info: object, owner = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA') => ({
    value: { owner, data: { parsed: { type: 'mint', info: { decimals: 6, mintAuthority: null, freezeAuthority: null, ...info } } } },
  });

  it('a clean pump.fun-style mint is sellable', () => {
    expect(mintSafetyFromRpc(mint({}))).toMatchObject({ decimals: 6, sell_blocked: false, mint_authority: false });
  });

  it('freeze authority, transfer hooks and permanent delegates block sells', () => {
    expect(mintSafetyFromRpc(mint({ freezeAuthority: 'Dev1111111111111111111111111111111111111111' }))?.sell_blocked).toBe(true);
    const t22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
    expect(mintSafetyFromRpc(mint({ extensions: [{ extension: 'transferHook', state: { programId: 'Hook1111' } }] }, t22))?.sell_blocked).toBe(true);
    expect(mintSafetyFromRpc(mint({ extensions: [{ extension: 'permanentDelegate', state: { delegate: 'Dev1' } }] }, t22))?.sell_blocked).toBe(true);
    expect(mintSafetyFromRpc(mint({ extensions: [{ extension: 'transferHook', state: { programId: null } }] }, t22))?.sell_blocked).toBe(false);
  });

  it('reads transfer fees and rejects non-mints', () => {
    const fee = mint({ extensions: [{ extension: 'transferFeeConfig', state: { newerTransferFee: { transferFeeBasisPoints: 300 } } }] });
    expect(mintSafetyFromRpc(fee)?.transfer_fee_bps).toBe(300);
    expect(mintSafetyFromRpc({ value: null })).toBeNull();
    expect(mintSafetyFromRpc(mint({}, 'SomeOtherProgram'))).toBeNull();
    expect(mintSafetyFromRpc(mint({ decimals: 99 }))).toBeNull();
  });
});

describe('parseOrder', () => {
  const ok = {
    account_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    chain: 'solana',
    address: MINT,
    side: 'buy',
    amount: '1000000000',
    idempotency_key: 'ext-1734120000-abc',
  };

  it('accepts a valid order with defaults', () => {
    expect(parseOrder(ok)).toEqual({ ...ok, amount: 1_000_000_000n, speed: 'normal', max_slippage_bps: 1500 });
  });

  it.each([
    ['not an object', null],
    ['bad account', { ...ok, account_id: 'x' }],
    ['other chain', { ...ok, chain: 'bsc' }],
    ['bad address', { ...ok, address: '0xabc' }],
    ['bad side', { ...ok, side: 'short' }],
    ['number amount (loses precision)', { ...ok, amount: 1e9 }],
    ['zero amount', { ...ok, amount: '0' }],
    ['negative amount', { ...ok, amount: '-5' }],
    ['huge buy', { ...ok, amount: '9'.repeat(25) }],
    ['bad speed', { ...ok, speed: 'ludicrous' }],
    ['slippage too high', { ...ok, max_slippage_bps: 9000 }],
    ['fractional slippage', { ...ok, max_slippage_bps: 1.5 }],
    ['short key', { ...ok, idempotency_key: 'abc' }],
    ['key with spaces', { ...ok, idempotency_key: 'has spaces in it' }],
  ])('rejects %s', (_name, body) => {
    expect(parseOrder(body)).toHaveProperty('error');
  });
});
