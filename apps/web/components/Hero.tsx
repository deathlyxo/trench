'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ARRIVE_KEY } from './Arrive';
import { coins, MAJORS, price } from '../lib/market';
import { useMe } from '../lib/useMe';

const TITLE = ['Learn', 'the', 'trenches', '/', 'with', 'fake', 'money'];
const ARRIVE_MS = 1450; // when the candle breaks through the clouds; matches the CSS delays on sc-lit, sc-shock, sc-wick

/**
 * Layered scene: still plate and cloud layers, candle drawn in code. It opens dark, the candle rises through the
 * clouds and an electric pulse lights the scene. Hovering the candle makes it glow and crackle; clicking it
 * swells the candle to fill the screen and fades into Boot Camp (signed in) or profile setup (everyone else).
 */
export default function Hero() {
  const root = useRef<HTMLElement>(null);
  const candle = useRef<HTMLAnchorElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const hot = useRef(false);
  const router = useRouter();
  const me = useMe();
  const [sol, setSol] = useState<number | null>(null);
  const [entering, setEntering] = useState(false);
  const dest = me?.handle ? '/academy/' : '/account/';

  useEffect(() => {
    coins([MAJORS[0]!]).then((r) => setSol(r[0]?.priceUsd ?? null)).catch(() => {});
  }, []);

  // gentle parallax: the layers shift a little with the pointer. No light follows it.
  useEffect(() => {
    const el = root.current!;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let tx = 0, ty = 0, x = 0, y = 0, raf = 0;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width) * 2 - 1;
      ty = ((e.clientY - r.top) / r.height) * 2 - 1;
    };
    const leave = () => (tx = ty = 0);
    const loop = () => {
      x += (tx - x) * 0.04;
      y += (ty - y) * 0.04;
      el.style.setProperty('--px', x.toFixed(4));
      el.style.setProperty('--py', y.toFixed(4));
      raf = requestAnimationFrame(loop);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    };
  }, []);

  // embers and electric arcs off the candle: a burst when it arrives, a crackle every few seconds, more on hover
  useEffect(() => {
    const cv = canvas.current!;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = cv.getContext('2d')!;
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 32;
    const s = sprite.getContext('2d')!;
    const g = s.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(220,255,235,1)');
    g.addColorStop(0.25, 'rgba(72,255,155,0.8)');
    g.addColorStop(1, 'rgba(72,255,155,0)');
    s.fillStyle = g;
    s.fillRect(0, 0, 32, 32);

    type Ember = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number };
    type Arc = { x1: number; y1: number; x2: number; y2: number; life: number; max: number };
    let embers: Ember[] = [];
    let arcs: Arc[] = [];
    let w = 0, h = 0, raf = 0, visible = true;
    const start = performance.now();
    let last = start, nextArc = start + ARRIVE_MS + 2500, burst = false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      w = cv.clientWidth;
      h = cv.clientHeight;
      cv.width = w * dpr;
      cv.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);
    const io = new IntersectionObserver(([e]) => (visible = Boolean(e?.isIntersecting)));
    io.observe(cv);

    const spawnArc = (c: DOMRect, r: DOMRect, down = false) => {
      const side = Math.random() < 0.5 ? -1 : 1;
      const x1 = c.left - r.left + c.width / 2 + (side * c.width) / 2;
      const y1 = c.top - r.top + c.height * (down ? 0.75 + Math.random() * 0.2 : 0.1 + Math.random() * 0.6);
      const reach = 40 + Math.random() * (down ? 160 : 90);
      arcs.push({
        x1,
        y1,
        x2: x1 + side * reach,
        y2: y1 + (down ? 30 + Math.random() * 70 : (Math.random() - 0.6) * 70),
        life: 0,
        max: 0.12 + Math.random() * 0.16,
      });
    };
    // a jagged line, re-jittered every frame so it flickers like a spark
    const drawArc = (a: Arc) => {
      const dx = a.x2 - a.x1, dy = a.y2 - a.y1, len = Math.hypot(dx, dy) || 1, n = 9;
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const off = i === 0 || i === n ? 0 : (Math.random() - 0.5) * len * 0.35 * Math.sin(t * Math.PI);
        const px = a.x1 + dx * t - (dy / len) * off, py = a.y1 + dy * t + (dx / len) * off;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      const k = 1 - a.life / a.max;
      ctx.strokeStyle = `rgba(72,255,155,${0.55 * k})`;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = `rgba(225,255,238,${0.9 * k})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) return (last = now);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!candle.current) return; // refs clear before this effect's cleanup on navigation
      const c = candle.current.getBoundingClientRect();
      const r = cv.getBoundingClientRect();
      const arrived = now - start > ARRIVE_MS;

      if (arrived && !burst) {
        burst = true;
        for (let i = 0; i < 7; i++) spawnArc(c, r, i < 4);
      }
      if (arrived && now > nextArc) {
        spawnArc(c, r);
        if (Math.random() < 0.4) spawnArc(c, r);
        nextArc = now + (hot.current ? 180 + Math.random() * 380 : 2400 + Math.random() * 2600);
      }
      const rate = arrived ? (hot.current ? 30 : 7) : 0; // embers per second
      if (Math.random() < rate * dt) {
        embers.push({
          x: c.left - r.left + c.width / 2 + (Math.random() - 0.5) * c.width * 1.4,
          y: c.top - r.top + c.height * (0.3 + Math.random() * 0.5),
          vx: (Math.random() - 0.5) * 12,
          vy: -(16 + Math.random() * 36),
          life: 0,
          max: 3 + Math.random() * 4,
          size: 1.5 + Math.random() * 3.5,
        });
      }

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      embers = embers.filter((p) => (p.life += dt) < p.max && p.y > -20);
      for (const p of embers) {
        p.vx = p.vx * 0.985 + Math.sin((p.life + p.size) * 2) * 4 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.globalAlpha = Math.sin((p.life / p.max) * Math.PI) * 0.75;
        ctx.drawImage(sprite, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
      }
      ctx.globalAlpha = 1;
      arcs = arcs.filter((a) => (a.life += dt) < a.max);
      arcs.forEach(drawArc);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, []);

  const enter = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return; // let new-tab clicks through
    e.preventDefault();
    if (entering) return;
    setEntering(true);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return router.push(dest);
    sessionStorage.setItem(ARRIVE_KEY, '1'); // the next page fades in from dark
    setTimeout(() => router.push(dest), 1050);
  };
  const heat = (on: boolean) => () => (hot.current = on);

  return (
    <section ref={root} className={`scene${entering ? ' entering' : ''}`} aria-label="Welcome">
      <div className="sc-layer sc-plate" aria-hidden />
      <div className="sc-halo" aria-hidden />

      <div className="sc-layer sc-clouds back" aria-hidden>
        <div className="cl">
          <div className="cl-shade" />
          <div className="cl-lit" />
        </div>
      </div>

      <Link
        ref={candle}
        href={dest}
        className="candle"
        onClick={enter}
        onPointerEnter={heat(true)}
        onPointerLeave={heat(false)}
        onFocus={heat(true)}
        onBlur={heat(false)}
        aria-label={me?.handle ? 'Discover: enter Boot Camp' : 'Discover: create your profile'}
      >
        <span className="candle-rig">
          <span className="candle-glow" aria-hidden />
          <span className="candle-wick" aria-hidden />
          <span className="candle-body" aria-hidden />
          <span className="candle-label">
            <span className="candle-arrow" aria-hidden>
              ↑
            </span>
            <span>Discover</span>
          </span>
        </span>
      </Link>

      <canvas ref={canvas} className="sc-embers" aria-hidden />
      <div className="sc-shock" aria-hidden />

      <div className="sc-layer sc-clouds front" aria-hidden>
        <div className="cl">
          <div className="cl-shade" />
          <div className="cl-lit" />
        </div>
      </div>
      <div className="sc-fade" aria-hidden />

      <div className="scene-copy">
        <h1 className="poster" aria-label="Learn the trenches with fake money">
          {TITLE.map((w, i) =>
            w === '/' ? (
              <br key={i} />
            ) : (
              <span key={i} className="word" style={{ '--i': i } as React.CSSProperties} aria-hidden>
                {w}{' '}
              </span>
            ),
          )}
        </h1>
      </div>
      <p className="hero-sub">Real memecoins. Real prices. Paper SOL.</p>

      <div className="scene-rail">
        <span>
          Start with <b>10 paper SOL</b>
        </span>
        <span>
          <span className="live-dot" aria-hidden /> SOL <b>{sol ? price(sol) : '…'}</b>
        </span>
      </div>

      <div className="sc-flash" aria-hidden />
    </section>
  );
}
