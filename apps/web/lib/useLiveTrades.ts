'use client';
import { useEffect, useRef } from 'react';
import { supabase } from './supabase';

/**
 * Calls `reload` whenever a trade changes: instantly for the signed-in user's own trades (Supabase Realtime, filtered
 * to their own rows by RLS), and every 15 s while the tab is visible for everyone else's (other profiles, the board).
 */
export function useLiveTrades(reload: () => void, enabled = true) {
  const latest = useRef(reload);
  latest.current = reload;
  useEffect(() => {
    if (!supabase || !enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // a fill writes a pending row and then settles it: one reload after the burst
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(), 400);
    };
    const channel = supabase
      .channel(`trades-live-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trades' }, soon)
      .subscribe();
    const poll = setInterval(() => !document.hidden && latest.current(), 15_000);
    const onShow = () => !document.hidden && latest.current();
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onShow);
      void supabase!.removeChannel(channel);
    };
  }, [enabled]);
}
