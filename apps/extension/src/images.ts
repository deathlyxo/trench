// The coin picture lookup is shared with the HQ site: supabase/functions/_shared/images.ts.
// Here, pictures found are also kept in chrome.storage, so each coin is looked up once, not on every panel open
// (looking up a whole positions list at once got four.meme to refuse us for 15 minutes).
import { known, onFound } from '../../../supabase/functions/_shared/images.ts';
export * from '../../../supabase/functions/_shared/images.ts';

const KEY = 'trench.images';
const KEEP = 3000; // newest pictures kept
let saving: ReturnType<typeof setTimeout> | undefined;

/** Loads the pictures found in earlier sessions. */
export async function loadKnown(): Promise<void> {
  const stored = (await chrome.storage.local.get(KEY))[KEY] as Record<string, string> | undefined;
  for (const [k, v] of Object.entries(stored ?? {})) if (!known.has(k)) known.set(k, v);
}

/** Remembers a picture that loaded, and saves the set soon (one write for a burst of finds). */
export function remember(key: string, url: string): void {
  known.delete(key);
  known.set(key, url);
  clearTimeout(saving);
  saving = setTimeout(() => void chrome.storage.local.set({ [KEY]: Object.fromEntries([...known].slice(-KEEP)) }), 2000);
}

onFound.cb = remember;
