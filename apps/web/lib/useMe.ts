'use client';
import { useEffect, useState } from 'react';
import { supabase } from './supabase';

/** Who's signed in: undefined while loading, null when signed out. */
export function useMe() {
  const [me, setMe] = useState<{ handle: string | null } | null | undefined>(supabase ? undefined : null);

  useEffect(() => {
    if (!supabase) return;
    const load = async () => {
      const { data } = await supabase!.auth.getUser();
      if (!data.user) return setMe(null);
      const { data: p } = await supabase!.from('profiles').select('handle').eq('user_id', data.user.id).maybeSingle();
      setMe({ handle: p?.handle ?? null });
    };
    void load();
    const { data } = supabase.auth.onAuthStateChange(() => void load());
    return () => data.subscription.unsubscribe();
  }, []);

  return me;
}
