type Pt = { x: number; y: number };

/** A smooth SVG path through the points (monotone cubic, Fritsch–Carlson): it never overshoots, so a flat stretch stays flat. */
export function smoothPath(p: Pt[]): string {
  if (p.length === 0) return '';
  if (p.length < 3) return p.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`).join('');
  const n = p.length;
  const dx = p.slice(1).map((q, i) => q.x - p[i]!.x);
  const s = p.slice(1).map((q, i) => (q.y - p[i]!.y) / (dx[i] || 1));
  const m = p.map((_, i) => (i === 0 ? s[0]! : i === n - 1 ? s[n - 2]! : s[i - 1]! * s[i]! <= 0 ? 0 : (s[i - 1]! + s[i]!) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (s[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i]! / s[i]!, b = m[i + 1]! / s[i]!, h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * s[i]!; m[i + 1] = t * b * s[i]!; }
  }
  let d = `M${p[0]!.x.toFixed(1)},${p[0]!.y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const a = p[i]!, b = p[i + 1]!, h = dx[i]! / 3;
    d += `C${(a.x + h).toFixed(1)},${(a.y + m[i]! * h).toFixed(1)} ${(b.x - h).toFixed(1)},${(b.y - m[i + 1]! * h).toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
  }
  return d;
}

/** Round axis bounds and a step (1, 2, 2.5 or 5 × a power of ten) that cover lo..hi in about `ticks` steps. */
export function niceScale(lo: number, hi: number, ticks = 4): { lo: number; hi: number; step: number } {
  const raw = (hi - lo || Math.abs(hi) || 1) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((k) => k * mag >= raw) ?? 10) * mag;
  return { lo: Math.floor(lo / step) * step, hi: Math.max(Math.ceil(hi / step) * step, Math.floor(lo / step) * step + step), step };
}
