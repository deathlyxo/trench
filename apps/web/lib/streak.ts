// Lesson streak, Duolingo style: finish a lesson on consecutive days to grow it.
// The streak lives in this browser. Passed lessons are also saved to your account when you're signed in (lib/progress.ts).

type Streak = { last: string; count: number; done: string[] };
const KEY = 'trench.streak';
const day = (d = new Date()) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD, local time

export function readStreak(): Streak {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '') as Streak;
    const yesterday = day(new Date(Date.now() - 86_400_000));
    // a streak survives until the end of the day after its last lesson
    return { ...s, count: s.last === day() || s.last === yesterday ? s.count : 0 };
  } catch {
    return { last: '', count: 0, done: [] };
  }
}

export function finishLesson(slug: string): Streak {
  const s = readStreak();
  const today = day();
  const next = { last: today, count: s.last === today ? s.count : s.count + 1, done: [...new Set([...s.done, slug])] };
  localStorage.setItem(KEY, JSON.stringify(next));
  window.dispatchEvent(new Event('trench-streak'));
  return next;
}

/** Adds lessons passed elsewhere (from your account) to this browser's list. */
export function mergeDone(slugs: string[]) {
  const s = readStreak();
  const done = [...new Set([...s.done, ...slugs])];
  if (done.length === s.done.length) return;
  localStorage.setItem(KEY, JSON.stringify({ ...s, done }));
  window.dispatchEvent(new Event('trench-streak'));
}
