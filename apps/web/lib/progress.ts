import { mergeDone, readStreak } from './streak';
import { supabase } from './supabase';

/**
 * Signed in: saves this browser's passed lessons (plus any just passed) to your account and pulls back the ones
 * passed on other devices. Signed out it does nothing, and progress stays in this browser until you sign in.
 */
export async function syncProgress(passed: string[] = []) {
  if (!supabase) return;
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return;
  const { data } = await supabase.rpc('pass_lessons', { p_slugs: [...new Set([...readStreak().done, ...passed])] });
  if (Array.isArray(data)) mergeDone(data as string[]);
}

/** When a trader earned the Certified Degen certificate, or null. Public profiles only (and your own). */
export async function certifiedAt(handle: string): Promise<Date | null> {
  if (!supabase) return null;
  const { data } = await supabase.rpc('certified_at', { p_handle: handle });
  return data ? new Date(data as string) : null;
}
