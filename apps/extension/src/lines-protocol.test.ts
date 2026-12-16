import { describe, expect, it } from 'vitest';
import { chartScale, tickFromClose } from './lines-protocol.ts';

describe('chart lines', () => {
  const price = 0.0007; // $700K MC at 1B supply
  const mcap = 700_000;

  const sol = 56;

  it('works out whether a chart plots market cap or price, in USD or in the chain coin', () => {
    expect(chartScale(900_000, price, mcap, sol)).toBe(1); // GMGN's default: USD market cap
    expect(chartScale(0.0009, price, mcap, sol)).toBeCloseTo(price / mcap, 15); // USD price
    expect(chartScale(13_000, price, mcap, sol)).toBeCloseTo(1 / sol, 12); // market cap in SOL
    expect(chartScale(0.000013, price, mcap, sol)).toBeCloseTo(price / mcap / sol, 18); // price in SOL
    expect(chartScale(0, price, mcap, sol)).toBe(1); // unknown: USD market cap
  });

  it('places a market-cap line at the same spot whatever the chart draws', () => {
    expect(500_000 * chartScale(900_000, price, mcap, sol)).toBe(500_000);
    expect(500_000 * chartScale(0.0009, price, mcap, sol)).toBeCloseTo(0.0005, 10);
    expect(500_000 * chartScale(13_000, price, mcap, sol)).toBeCloseTo(500_000 / sol, 6);
  });
});

describe('live ticks from the site chart', () => {
  const api = { priceUsd: 0.0007, mcapUsd: 700_000, nativeUsd: 56, address: '42obczZ5kJpSpyqUGpvvo9f4up6Csvk6pXbQmtXKpump', pair: 'DMrQLfghg2VTDkZ9Qxbepp4fYrnU6JNBP4jPgJqHHUnT' };

  it('reads a market-cap chart and a price chart as the same market cap', () => {
    expect(tickFromClose(760_000, 'sol/x/USD/MCAP', api)).toEqual({ mcapUsd: 760_000, priceUsd: 0.00076 });
    const p = tickFromClose(0.00076, 'sol/x/USD/PRICE', api)!;
    expect(p.mcapUsd).toBeCloseTo(760_000);
  });

  it('ignores a chart that is not this token, unless its symbol names the token', () => {
    expect(tickFromClose(5_000_000, 'other/USD', api)).toBeNull(); // 7x off and unnamed: a stale chart
    expect(tickFromClose(5_000_000, `sol/${api.address}/USD/MCAP`, api)!.mcapUsd).toBe(5_000_000); // a real 7x pump
    expect(tickFromClose(0, 'x', api)).toBeNull();
  });

  it('converts a chart drawn in the chain coin instead of reading it as USD', () => {
    // the bug: a named SOL-mode chart showing 12,500 SOL was taken as a $12.5K market cap (entry ~56x too low)
    const named = `sol/${api.address}/SOL/MCAP`;
    expect(tickFromClose(12_500, named, api)!.mcapUsd).toBeCloseTo(700_000, 0);
    expect(tickFromClose(0.0000125, named, api)!.mcapUsd).toBeCloseTo(700_000, 0); // price in SOL
    const bnb = { ...api, nativeUsd: 600 };
    expect(tickFromClose(0.00000117, `bsc/${api.address}/BNB`, bnb)!.mcapUsd).toBeCloseTo(702_000, -3); // BNB price chart
  });

  it('never trusts a value far off the API, even on a chart that names the token', () => {
    expect(tickFromClose(70_000_000, `sol/${api.address}/USD/MCAP`, api)).toBeNull(); // 100x
  });
});

describe('order labels on the chart', () => {
  it('says the order type, then the amount', async () => {
    const { orderLabel } = await import('./lines-protocol.ts');
    expect(orderLabel({ kind: 'limit', side: 'buy', amount: 0.5 }, 'SOL')).toBe('Limit 0.5 SOL');
    expect(orderLabel({ kind: 'limit', side: 'sell', pct: 50 }, 'SOL')).toBe('Limit 50%');
    expect(orderLabel({ kind: 'tp', side: 'sell', pct: 100 }, 'BNB')).toBe('TP 100%');
    expect(orderLabel({ kind: 'sl', side: 'sell', pct: 25 }, 'ETH')).toBe('SL 25%');
  });
});
