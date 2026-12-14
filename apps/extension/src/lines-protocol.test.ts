import { describe, expect, it } from 'vitest';
import { chartUnits, toChartValue } from './lines-protocol.ts';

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
