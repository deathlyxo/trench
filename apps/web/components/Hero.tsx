'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { coins, MAJORS, price } from '../lib/market';

const TITLE = ['Learn', 'the', 'trenches', '/', 'with', 'fake', 'money'];

/**
 * Layered scene: photo plate and two cloud layers (still images, so nothing loops visibly) with the candle drawn in code.
 * Motion is ping-pong or procedural, so it never shows a seam. The cursor tilts the layers, lights the title and
 * wakes the candle; clicking the candle surges it and enters Boot Camp.
 */
export default function Hero() {
  const root = useRef<HTMLElement>(null);
  const candle = useRef<HTMLAnchorElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useRef(0);
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const router = useRouter();
  const [sol, setSol] = useState<number | null>(null);
  const [entering, setEntering] = useState(false);

  useEffect(() => {
    coins([MAJORS[0]!]).then((r) => setSol(r[0]?.priceUsd ?? null)).catch(() => {});
  }, []);

  // pointer: parallax, title light, candle proximity. Smoothed in one rAF loop.
  useEffect(() => {
    const el = root.current!;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let tx = 0, ty = 0, x = 0, y = 0, tn = 0, raf = 0;

    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width) * 2 - 1;
      ty = ((e.clientY - r.top) / r.height) * 2 - 1;
      mouse.current = { x: e.clientX - r.left, y: e.clientY - r.top };
      const c = candle.current!.getBoundingClientRect();
      const d = Math.hypot(e.clientX - (c.left + c.width / 2), (e.clientY - (c.top + c.height / 2)) * 0.55);
      tn = Math.max(0, 1 - d / Math.max(260, r.width * 0.32));
      candle.current!.style.setProperty('--hy', `${(((e.clientY - c.top) / c.height) * 100).toFixed(1)}%`);
      const t = title.current!.getBoundingClientRect();
      title.current!.style.setProperty('--tx', `${e.clientX - t.left}px`);
      title.current!.style.setProperty('--ty', `${e.clientY - t.top}px`);
    };
    const leave = () => {
      tx = ty = tn = 0;
      mouse.current = null;
      title.current!.style.setProperty('--tx', '-999px');
    };
    const loop = () => {
      x += (tx - x) * 0.05;
      y += (ty - y) * 0.05;
      near.current += (tn - near.current) * 0.07;
      el.style.setProperty('--px', x.toFixed(4));
      el.style.setProperty('--py', y.toFixed(4));
      el.style.setProperty('--near', near.current.toFixed(3));
      raf = requestAnimationFrame(loop);
    };

    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    if (!reduce) raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    };
  }, []);

  // embers: green sparks rising off the candle, pushed away by the cursor, busier when you're near
  useEffect(() => {
    const cv = canvas.current!;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = cv.getContext('2d')!;
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 32;
    const s = sprite.getContext('2d')!;
    const g = s.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(220,255,235,1)');
    g.addColorStop(0.25, 'rgba(72,255,155,0.9)');
    g.addColorStop(1, 'rgba(72,255,155,0)');
    s.fillStyle = g;
    s.fillRect(0, 0, 32, 32);

    type P = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number };
    let parts: P[] = [];
    let w = 0, h = 0, raf = 0, visible = true, last = performance.now();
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

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) return (last = now);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!candle.current) return; // refs clear before this effect's cleanup on navigation
      const c = candle.current.getBoundingClientRect();
      const r = cv.getBoundingClientRect();
      const cx = c.left - r.left + c.width / 2;
      const rate = 10 + near.current * 50; // sparks per second
      if (Math.random() < rate * dt) {
        parts.push({
          x: cx + (Math.random() - 0.5) * c.width * 1.6,
          y: c.top - r.top + c.height * (0.35 + Math.random() * 0.5),
          vx: (Math.random() - 0.5) * 12,
          vy: -(18 + Math.random() * 40),
          life: 0,
          max: 3 + Math.random() * 4,
          size: 2 + Math.random() * 5,
        });
      }
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      const m = mouse.current;
      parts = parts.filter((p) => (p.life += dt) < p.max && p.y > -20);
      for (const p of parts) {
        if (m) {
          const dx = p.x - m.x, dy = p.y - m.y, d2 = dx * dx + dy * dy;
          if (d2 < 120 * 120 && d2 > 1) {
            const f = (1 - Math.sqrt(d2) / 120) * 260 * dt;
            p.vx += (dx / Math.sqrt(d2)) * f;
            p.vy += (dy / Math.sqrt(d2)) * f;
          }
        }
        p.vx *= 0.985;
        p.vx += Math.sin((p.life + p.size) * 2) * 4 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const a = Math.sin((p.life / p.max) * Math.PI);
        ctx.globalAlpha = a * 0.9;
        ctx.drawImage(sprite, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
      }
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
    const wait = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 850;
    setTimeout(() => router.push('/academy/'), wait);
  };

  return (
    <section ref={root} className={`scene${entering ? ' entering' : ''}`} aria-label="Welcome">
      <div className="sc-layer sc-plate" aria-hidden />
      <div className="sc-sky-light" aria-hidden />
      <div className="sc-halo" aria-hidden />

      <div className="sc-layer sc-clouds back" aria-hidden>
        <div className="cl">
          <div className="cl-shade" />
          <div className="cl-lit" />
        </div>
      </div>

      <Link ref={candle} href="/academy/" className="candle" onClick={enter} aria-label="Discover: enter Boot Camp">
        <span className="candle-wick" aria-hidden />
        <span className="candle-body" aria-hidden />
        <span className="candle-label">
          <span className="candle-arrow" aria-hidden>↑</span>
          Discover
        </span>
      </Link>

      <canvas ref={canvas} className="sc-embers" aria-hidden />

      <div className="sc-layer sc-clouds front" aria-hidden>
        <div className="cl">
          <div className="cl-shade" />
          <div className="cl-lit" />
        </div>
      </div>
      <div className="sc-fade" aria-hidden />

      <div className="scene-copy">
        <h1 ref={title} className="poster" aria-label="Learn the trenches with fake money">
          {/* two copies: the plain title, and a green one revealed around the cursor like a torch */}
          <Words />
          <span className="poster-torch" aria-hidden>
            <Words />
          </span>
        </h1>
        <p className="hero-sub">Real memecoins. Real prices. Paper SOL. Touch the candle to start.</p>
      </div>

      <dl className="hero-stat hero-stat-l">
        <dt>Paper SOL to start</dt>
        <dd>10</dd>
      </dl>
      <dl className="hero-stat hero-stat-r">
        <dt>
          <span className="live-dot" aria-hidden /> SOL right now
        </dt>
        <dd>{sol ? price(sol) : '…'}</dd>
      </dl>

      <div className="sc-flash" aria-hidden />
    </section>
  );
}

function Words() {
  return TITLE.map((w, i) =>
    w === '/' ? (
      <br key={i} />
    ) : (
      <span key={i} className="word" style={{ '--i': i } as React.CSSProperties} aria-hidden>
        {w}{' '}
      </span>
    ),
  );
}
