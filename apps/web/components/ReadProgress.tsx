'use client';
import { useEffect, useRef } from 'react';

/** A thin bar under the top bar that fills as you read down the page. */
export default function ReadProgress() {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const set = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      bar.current?.style.setProperty('--read', String(max > 0 ? Math.min(1, scrollY / max) : 0));
    };
    set();
    addEventListener('scroll', set, { passive: true });
    addEventListener('resize', set);
    return () => {
      removeEventListener('scroll', set);
      removeEventListener('resize', set);
    };
  }, []);
  return <div ref={bar} className="read-progress" aria-hidden />;
}
