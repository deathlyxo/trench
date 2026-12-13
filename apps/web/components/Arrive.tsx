'use client';
import { useEffect, useState } from 'react';

export const ARRIVE_KEY = 'trench.arrive';

/** After the landing candle's enter animation, the next page fades in from the same dark screen. */
export default function Arrive() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!sessionStorage.getItem(ARRIVE_KEY)) return;
    sessionStorage.removeItem(ARRIVE_KEY);
    setShow(true);
    const t = setTimeout(() => setShow(false), 900);
    return () => clearTimeout(t);
  }, []);
  return show ? <div className="arrive" aria-hidden /> : null;
}
