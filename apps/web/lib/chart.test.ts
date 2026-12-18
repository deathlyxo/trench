import { describe, expect, it } from 'vitest';
import { niceScale, smoothPath } from './chart';

describe('smoothPath', () => {
  it('passes through every point and keeps a flat run flat', () => {
    const d = smoothPath([{ x: 0, y: 10 }, { x: 10, y: 10 }, { x: 20, y: 10 }, { x: 30, y: 0 }]);
    expect(d.startsWith('M0.0,10.0')).toBe(true);
    expect(d).toContain(' 10.0,10.0C');
    expect(d.endsWith(' 30.0,0.0')).toBe(true);
    // the first segment's control points stay on y = 10 (no bump before the rise)
    expect(d.split('C')[1]).toBe('3.3,10.0 6.7,10.0 10.0,10.0');
  });
  it('draws straight lines for one or two points', () => {
    expect(smoothPath([{ x: 0, y: 0 }, { x: 5, y: 5 }])).toBe('M0.0,0.0L5.0,5.0');
  });
});

describe('niceScale', () => {
  it('rounds to friendly steps that cover the range', () => {
    const a = niceScale(0, 0.024);
    expect(a.lo).toBe(0);
    expect(a.step).toBeCloseTo(0.01);
    expect(a.hi).toBeCloseTo(0.03);
    const s = niceScale(-0.4, 4.05);
    expect(s.step).toBe(2);
    expect(s.lo).toBeLessThanOrEqual(-0.4);
    expect(s.hi).toBeGreaterThanOrEqual(4.05);
  });
  it('handles a flat zero line', () => {
    expect(niceScale(0, 0).hi).toBeGreaterThan(0);
  });
});
