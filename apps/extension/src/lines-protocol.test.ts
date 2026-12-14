import { describe, expect, it } from 'vitest';
import { chartUnits, tickFromClose, toChartValue } from './lines-protocol.ts';

describe('chart lines', () => {
  const price = 0.0007; // $700K MC at 1B supply
  const mcap = 700_000;

  it('detects whether a chart plots market cap or price from its visible range', () => {
    expect(chartUnits(900_000, price, mcap)).toBe('mcap'); // GMGN's default
    expect(chartUnits(0.0009, price, mcap)).toBe('price');
    expect(chartUnits(0, price, mcap)).toBe('mcap'); // unknown: default to market cap
  });

  it('places a market-cap line as is on an MC chart, and at the equivalent price on a price chart', () => {
    expect(toChartValue(500_000, 'mcap', price, mcap)).toBe(500_000);
    expect(toChartValue(500_000, 'price', price, mcap)).toBeCloseTo(0.0005, 10);
  });
});

describe('live ticks from the site chart', () => {
  const api = { priceUsd: 0.0007, mcapUsd: 700_000, address: '42obczZ5kJpSpyqUGpvvo9f4up6Csvk6pXbQmtXKpump', pair: 'DMrQLfghg2VTDkZ9Qxbepp4fYrnU6JNBP4jPgJqHHUnT' };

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
});
