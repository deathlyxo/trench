'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { coins, MAJORS, price } from '../lib/market';

export default function Hero() {
  const video = useRef<HTMLVideoElement>(null);
  const [sol, setSol] = useState<number | null>(null);

  useEffect(() => {
    // respect reduced motion: keep the still first frame
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) video.current?.pause();
    coins([MAJORS[0]!]).then((r) => setSol(r[0]?.priceUsd ?? null)).catch(() => {});
  }, []);

  return (
    <section className="hero">
      <video ref={video} className="hero-video" src="/hero/candle.mp4" autoPlay muted loop playsInline preload="auto" aria-hidden />
      <div className="hero-shade" aria-hidden />
      <div className="hero-pulse" aria-hidden />

      <div className="hero-copy">
        <h1 className="poster">
          Learn the trenches
          <br />
          with fake money
        </h1>
        <p className="hero-sub">Real memecoins. Real prices. Paper SOL. Lessons that grade every trade you make.</p>
        <div className="hero-actions">
          <Link href="/academy/" className="btn btn-primary">Start Boot Camp</Link>
          <Link href="/coins/" className="btn btn-glass">See live coins</Link>
        </div>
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
    </section>
  );
}
