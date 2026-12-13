'use client';
import { useEffect, useState } from 'react';

export const ARRIVE_KEY = 'trench.arrive';

/** After the landing candle's Ape in flash, the next page opens on the same green and fades it away. */
export default function Arrive() {
  // read on the first render, not in an effect, so the cover is there from the very first frame
  const [show, setShow] = useState(() => typeof window !== 'undefined' && sessionStorage.getItem(ARRIVE_KEY) === '1');
  useEffect(() => {
    if (!show) return;
    sessionStorage.removeItem(ARRIVE_KEY);
    const t = setTimeout(() => setShow(false), 950);
    return () => clearTimeout(t);
  }, [show]);
  return show ? <div className="arrive" aria-hidden /> : null;
}
