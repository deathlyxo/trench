// Lesson streak, Duolingo style: finish a lesson on consecutive days to grow it.
// shortcut: kept in this browser's localStorage, so it doesn't follow you across devices; move to a server progress table with missions.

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
