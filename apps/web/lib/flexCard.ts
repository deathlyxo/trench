/** A 1200×630 PNG of a trader's paper results, for posting on X or Telegram. Drawn locally: no server, no uploads. */
export type Flex = {
  handle: string; total: string; positive: boolean; returnPct: number | null; winRate: number | null;
  closed: number; best: { symbol: string; pct: number } | null; certified: boolean;
};

export async function flexCardBlob(f: Flex): Promise<Blob> {
  const W = 1200, H = 630;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  await document.fonts.ready;
  const font = getComputedStyle(document.body).fontFamily;
  const up = '#2fd18b', down = '#ff5c6c', paper = '#f5b942', muted = '#8b948f';

  // background: near black with a green glow behind the number
  g.fillStyle = '#0b0d10'; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(820, 300, 20, 820, 300, 560);
  glow.addColorStop(0, f.positive ? 'rgba(47,209,139,0.28)' : 'rgba(255,92,108,0.24)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);

  // candle mark, top left
  g.fillStyle = up; g.fillRect(72, 70, 14, 46); g.fillRect(78, 58, 2, 70);
  g.fillStyle = '#fff'; g.font = `800 34px ${font}`; g.textBaseline = 'middle'; g.fillText('Trench', 104, 94);

  // PAPER stamp, top right
  g.save(); g.translate(1040, 92); g.rotate(-0.08);
  g.strokeStyle = paper; g.lineWidth = 4; g.setLineDash([10, 6]); g.strokeRect(-92, -30, 184, 60);
  g.fillStyle = paper; g.font = `900 34px ${font}`; g.textAlign = 'center'; g.fillText('PAPER', 0, 2);
  g.restore();

  // avatar initial with the certificate ring
  g.textAlign = 'left';
  g.beginPath(); g.arc(118, 240, 46, 0, Math.PI * 2); g.fillStyle = '#14171c'; g.fill();
  if (f.certified) { g.lineWidth = 6; g.strokeStyle = paper; g.stroke(); }
  g.fillStyle = '#fff'; g.font = `800 44px ${font}`; g.textAlign = 'center'; g.fillText(f.handle[0]!.toUpperCase(), 118, 242);
  g.textAlign = 'left'; g.font = `800 46px ${font}`; g.fillText(f.handle, 186, 226);
  g.fillStyle = f.certified ? paper : muted; g.font = `600 26px ${font}`;
  g.fillText(f.certified ? 'Certified Degen' : 'Paper trader', 186, 266);

  // the big number
  g.fillStyle = muted; g.font = `600 28px ${font}`; g.fillText('Total paper profit', 72, 360);
  g.fillStyle = f.positive ? up : down; g.font = `900 104px ${font}`; g.fillText(f.total, 66, 440);

  // three small stats
  const stats: [string, string][] = [
    ['Return', f.returnPct == null ? '–' : `${f.returnPct >= 0 ? '+' : ''}${f.returnPct.toFixed(1)}%`],
    ['Win rate', f.winRate == null ? '–' : `${Math.round(f.winRate)}% of ${f.closed}`],
    ['Best trade', f.best ? `${f.best.symbol} ${f.best.pct >= 0 ? '+' : ''}${Math.round(f.best.pct)}%` : '–'],
  ];
  stats.forEach(([k, v], i) => {
    const x = 72 + i * 360;
    g.fillStyle = muted; g.font = `600 24px ${font}`; g.fillText(k, x, 530);
    g.fillStyle = '#fff'; g.font = `800 36px ${font}`; g.fillText(v, x, 572);
  });

  g.fillStyle = '#4a524e'; g.font = `500 20px ${font}`; g.textAlign = 'right';
  g.fillText('Fake money, real prices. Not financial advice.', W - 72, H - 28);

  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('canvas'))), 'image/png'));
}
