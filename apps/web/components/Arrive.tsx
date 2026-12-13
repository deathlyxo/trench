'use client';
import { useLayoutEffect, useState } from 'react';

export const ARRIVE_KEY = 'trench.arrive';

/** After the landing candle's Ape in flash, the next page opens on the same green and fades it away.
 *  Shown from a layout effect: it lands before the first paint (no flash of the page) without making the
 *  server and client renders differ. */
export default function Arrive() {
  const [show, setShow] = useState(false);
  useLayoutEffect(() => {
    if (sessionStorage.getItem(ARRIVE_KEY) !== '1') return;
    sessionStorage.removeItem(ARRIVE_KEY);
    setShow(true);
    const t = setTimeout(() => setShow(false), 950);
    return () => clearTimeout(t);
  }, []);
  return show ? <div className="arrive" aria-hidden /> : null;
}
