'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ARRIVE_KEY } from './Arrive';
import { coins, MAJORS, price } from '../lib/market';
import { useMe } from '../lib/useMe';

const TITLE = ['Survive', 'the', '/', 'trenches'];
const IMPACT_MS = 800; // the candle breaks the cloud surface; matches the 0.8s CSS delays on sc-lit, sc-shake, sc-heave

/**
 * Layered scene: still plate and cloud layers, candle drawn in code. It opens dark, then the candle bursts up
 * through the clouds: the screen shakes, the clouds heave and throw off smoke, and the light flares. Hovering the
 * candle makes it glow; clicking it (Ape in) grows the candle off the top and a green flash carries you into Boot Camp
 * (signed in) or profile setup (everyone else).
 */
export default function Hero() {
  const root = useRef<HTMLElement>(null);
  const candle = useRef<HTMLAnchorElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const hot = useRef(false);
  const leaving = useRef(false);
  const router = useRouter();
  const me = useMe();
  const [sol, setSol] = useState<number | null>(null);
  const [entering, setEntering] = useState(false);
  const dest = me?.handle ? '/academy/' : '/account/';

  // load the next page ahead of time so the flash never waits on it
  useEffect(() => router.prefetch(dest), [router, dest]);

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

  // lightning: each time the pulse starts up the candle, a few small flashes go off in random cloud patches
  useEffect(() => {
    const el = root.current!;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const slots = Array.from(el.querySelectorAll<HTMLElement>('.cl-flash'));
    const body = el.querySelector<HTMLElement>('.candle-body')!;
    const rand = (a: number, b: number) => a + Math.random() * (b - a);
    const timers: number[] = [];
    // patches in image coordinates; the cloud tops sit around 50 to 68% down each cloud image
    const zones: [number, number][] = [[20, 36], [40, 60], [64, 80]];
    const strike = (e: AnimationEvent) => {
      if (e.animationName !== 'sc-charge' || leaving.current) return;
      const picks = zones.slice().sort(() => Math.random() - 0.5).slice(0, 2 + Math.floor(Math.random() * 2));
      const free = slots.slice().sort(() => Math.random() - 0.5);
      picks.forEach(([x0, x1], i) => {
        const slot = free[i]!;
        timers.push(
          window.setTimeout(() => {
            slot.style.setProperty('--fx', `${rand(x0, x1).toFixed(1)}%`);
            slot.style.setProperty('--fy', `${rand(56, 70).toFixed(1)}%`);
            slot.style.setProperty('--fw', `${rand(9, 13).toFixed(1)}%`);
            slot.style.setProperty('--fh', `${rand(18, 26).toFixed(1)}%`);
            // eased swells, never a jump: rise, dip, a second brighter swell, then a long fade out
            const peak = rand(0.75, 1);
            const ease = 'cubic-bezier(.45,0,.55,1)';
            slot.animate(
              [
                { opacity: 0, easing: ease },
                { opacity: peak * 0.7, offset: 0.12, easing: ease },
                { opacity: peak * 0.35, offset: 0.24, easing: ease },
                { opacity: peak, offset: 0.36, easing: 'cubic-bezier(.3,0,.6,1)' },
                { opacity: 0 },
              ],
              { duration: rand(1100, 1500) },
            );
          }, i === 0 ? rand(0, 80) : rand(120, 520)),
        );
      });
    };
    body.addEventListener('animationstart', strike);
    body.addEventListener('animationiteration', strike);
    return () => {
      timers.forEach(clearTimeout);
      body.removeEventListener('animationstart', strike);
      body.removeEventListener('animationiteration', strike);
    };
  }, []);

  // canvas: smoke thrown off the clouds on impact (and a slow churn at the candle's base), plus rising embers
  useEffect(() => {
    const cv = canvas.current!;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = cv.getContext('2d')!;
    const sprite = (stops: [number, string][]) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const x = c.getContext('2d')!;
      const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      for (const [o, col] of stops) g.addColorStop(o, col);
      x.fillStyle = g;
      x.fillRect(0, 0, 64, 64);
      return c;
    };
    const spark = sprite([[0, 'rgba(200,255,225,0.9)'], [0.2, 'rgba(110,255,175,0.45)'], [0.55, 'rgba(72,255,155,0.12)'], [1, 'rgba(72,255,155,0)']]);
    const smoke = sprite([[0, 'rgba(78,92,86,0.9)'], [0.5, 'rgba(60,72,67,0.5)'], [1, 'rgba(50,60,56,0)']]);
    const smokeLit = sprite([[0, 'rgba(110,190,148,0.8)'], [0.5, 'rgba(70,140,105,0.4)'], [1, 'rgba(50,110,80,0)']]);

    type P = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; grow: number; lit?: boolean; ph?: number };
    let embers: P[] = [];
    let puffs: P[] = [];
    let w = 0, h = 0, raf = 0, visible = true;
    const start = performance.now();
    let last = start, nextChurn = start + IMPACT_MS + 1200, impact = false;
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

    const rand = (a: number, b: number) => a + Math.random() * (b - a);

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) return (last = now);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!candle.current || leaving.current) return; // refs clear before cleanup; once leaving, the canvas rests
      const c = candle.current.getBoundingClientRect();
      const r = cv.getBoundingClientRect();
      const cx = c.left - r.left + c.width / 2;
      const surface = c.bottom - r.top - c.height * 0.42; // where the candle meets the cloud tops
      const t = now - start;

      if (t > IMPACT_MS && !impact) {
        impact = true;
        for (let i = 0; i < 34; i++) {
          const dir = Math.random() < 0.5 ? -1 : 1;
          puffs.push({
            x: cx + dir * rand(0, c.width * 0.6), y: surface + rand(-10, 30),
            vx: dir * rand(60, 420), vy: -rand(20, 160),
            life: 0, max: rand(1.4, 2.8), size: rand(30, 80), grow: rand(1.2, 2.6), lit: Math.random() < 0.45,
          });
        }
        for (let i = 0; i < 24; i++) {
          embers.push({
            x: cx + rand(-1, 1) * c.width * 0.5, y: surface,
            vx: rand(-120, 120), vy: -rand(90, 300),
            life: 0, max: rand(1.2, 2.6), size: rand(2, 4.5), grow: 0, ph: rand(0, 6.3),
          });
        }
      }
      if (impact && now > nextChurn) {
        // slow smoke curling at the base keeps the candle rooted in the clouds
        puffs.push({
          x: cx + rand(-1, 1) * c.width, y: surface + rand(0, 20),
          vx: rand(-14, 14), vy: -rand(4, 14),
          life: 0, max: rand(3.5, 5), size: rand(40, 70), grow: rand(0.6, 1.2), lit: Math.random() < 0.6,
        });
        nextChurn = now + rand(450, 900);
      }
      const rate = impact ? (hot.current ? 7 : 2.5) : 0; // motes per second
      if (Math.random() < rate * dt) {
        embers.push({
          x: cx + rand(-1.6, 1.6) * c.width, y: c.top - r.top + c.height * rand(0.1, 0.6),
          vx: rand(-4, 4), vy: -rand(7, 20),
          life: 0, max: rand(5, 9), size: rand(2.5, 6), grow: 0, ph: rand(0, 6.3),
        });
      }

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
      puffs = puffs.filter((p) => (p.life += dt) < p.max);
      for (const p of puffs) {
        const k = p.life / p.max;
        p.vx *= 1 - 2.2 * dt; // air drag
        p.vy *= 1 - 1.6 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const s = p.size * (1 + p.grow * k);
        ctx.globalAlpha = Math.min(1, k * 8) * (1 - k) ** 1.4 * 0.6;
        ctx.drawImage(p.lit ? smokeLit : smoke, p.x - s, p.y - s, s * 2, s * 2);
      }
      ctx.globalCompositeOperation = 'lighter';
      embers = embers.filter((p) => (p.life += dt) < p.max && p.y > -20);
      for (const p of embers) {
        const ph = p.ph ?? 0;
        p.vx = p.vx * (1 - 1.5 * dt) + Math.sin(p.life * 0.9 + ph) * 9 * dt; // slow lazy wander
        p.vy = p.vy * (1 - 0.8 * dt) - 3 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const twinkle = 0.65 + 0.35 * Math.sin(p.life * 2.6 + ph * 3);
        ctx.globalAlpha = Math.sin((p.life / p.max) * Math.PI) * 0.42 * twinkle;
        ctx.drawImage(spark, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
      }
      ctx.globalAlpha = 1;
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
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return router.push(dest);
    leaving.current = true;
    setEntering(true);
    sessionStorage.setItem(ARRIVE_KEY, '1'); // the next page opens on the same green and fades it out
    setTimeout(() => router.push(dest), 1100); // the candle fills the screen by 0.85s and the flash is full at 1.05s
  };
  const heat = (on: boolean) => () => (hot.current = on);

  return (
    <>
      <section ref={root} className={`scene${entering ? ' entering' : ''}`} aria-label="Welcome">
        <div className="sc-layer sc-plate" aria-hidden />
        <div className="sc-halo" aria-hidden />

        <div className="sc-layer sc-clouds back" aria-hidden>
          <div className="cl-pop">
            <div className="cl">
              <div className="cl-shade" />
              <div className="cl-lit" />
            </div>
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
          aria-label={me?.handle ? 'Ape in: enter Boot Camp' : 'Ape in: create your profile'}
        >
          <span className="candle-rig">
            <span className="candle-glow" aria-hidden />
            <span className="candle-aura" aria-hidden />
            <span className="candle-wick" aria-hidden />
            <span className="candle-body" aria-hidden>
              <span className="candle-sheen" />
            </span>
            <span className="candle-flare" aria-hidden />
            <span className="candle-label">
              <span className="candle-arrow" aria-hidden>
                ↑
              </span>
              <span>Ape in</span>
            </span>
          </span>
        </Link>

        <canvas ref={canvas} className="sc-embers" aria-hidden />

        <div className="sc-layer sc-clouds front" aria-hidden>
          <div className="cl-pop">
            <div className="cl">
              <div className="cl-shade" />
              <div className="cl-lit" />
              <div className="cl-flash" />
              <div className="cl-flash" />
              <div className="cl-flash" />
              <div className="cl-flash" />
            </div>
          </div>
        </div>
        <div className="sc-fade" aria-hidden />

        <div className="scene-copy">
          <h1 className="poster" aria-label="Survive the trenches">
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
        <p className="hero-sub">Live memecoins, paper SOL, zero real money at risk. Train here first.</p>

        <div className="scene-rail">
          <span>
            Start with <b>10 paper SOL</b>
          </span>
          <span>
            <span className="live-dot" aria-hidden /> SOL <b>{sol ? price(sol) : '…'}</b>
          </span>
        </div>
      </section>
      {/* outside the scene's stacking context so the flash covers the nav too */}
      <div className={`sc-burst${entering ? ' on' : ''}`} aria-hidden />
    </>
  );
}
