import { useId } from 'react';

/** Tiny area chart through a few price points; green if it ended higher than it started. */
export default function Sparkline({ points, w = 120, h = 36, fill = true }: { points: number[]; w?: number; h?: number; fill?: boolean }) {
  const id = useId();
  if (points.length < 2) return <svg width={w} height={h} aria-hidden />;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || 1;
  const xy = points.map((p, i) => [(i / (points.length - 1)) * w, h - 3 - ((p - lo) / span) * (h - 6)] as const);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const up = points[points.length - 1]! >= points[0]!;
  const color = up ? 'var(--up)' : 'var(--down)';

  return (
    <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.35" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <path d={`${line}L${w},${h}L0,${h}Z`} fill={`url(#${id})`} />}
      <path d={line} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx={xy[xy.length - 1]![0] - 1.5} cy={xy[xy.length - 1]![1]} r="2.5" fill={color} />
    </svg>
  );
}
