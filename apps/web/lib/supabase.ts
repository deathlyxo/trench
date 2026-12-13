import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** null until .env.local has the Supabase project's URL and anon key. Pages show a "not connected" state then. */
export const supabase = url && key ? createClient(url, key) : null;
