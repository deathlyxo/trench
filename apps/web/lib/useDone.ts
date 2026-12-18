'use client';
import { useEffect, useState } from 'react';
import { syncProgress } from './progress';
import { readStreak } from './streak';

/** Lessons passed in this browser (plus your account's, once synced). null until read, so nothing flashes open. */
export function useDone() {
  const [done, setDone] = useState<string[] | null>(null);
  useEffect(() => {
    const sync = () => setDone(readStreak().done);
    sync();
    window.addEventListener('trench-streak', sync);
    void syncProgress();
    return () => window.removeEventListener('trench-streak', sync);
  }, []);
  return done;
}
