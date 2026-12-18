import lessons from '../../../content/academy/lessons.json';

export type Lesson = (typeof lessons)[number];

/** Boot Camp's four worlds, a climb from the trenches to an all-time high. Each holds four lessons from lessons.json. */
export const WORLDS = [
  { id: 'the-trenches', name: 'The Trenches', level: 'Recruit', art: '/camp/town.webp', tint: '#3ddc84', blurb: 'Where everyone starts: what a memecoin is, the tools, and your first paper trade.' },
  { id: 'bonding-curve', name: 'The Bonding Curve', level: 'Private', art: '/camp/valley.webp', tint: '#8cf04f', blurb: 'Climb out: how launches are priced, how pools move, and why coins pump.' },
  { id: 'no-mans-land', name: "No Man's Land", level: 'Sergeant', art: '/camp/nomansland.webp', tint: '#ff6b6b', blurb: 'The ground between where the traps are: rugs, bundles, fake volume and scams on people.' },
  { id: 'ath-summit', name: 'ATH Summit', level: 'General', art: '/camp/peaks.webp', tint: '#5fd3ff', blurb: 'The top, and staying there: sizing, timing, tracking wallets and keeping your head.' },
] as const;

export type World = (typeof WORLDS)[number];

export const lessonsIn = (world: string): Lesson[] => lessons.filter((l) => l.world === world);
export const worldOf = (slug: string) => WORLDS.find((w) => w.id === lessons.find((l) => l.slug === slug)?.world);

/** The final exam: random questions from every lesson, full marks needed. Saved alongside lesson passes. */
export const EXAM = 'final-exam';
export const EXAM_SIZE = 20;

/** Every lesson passed: the final exam opens. */
export const allLessons = (done: string[]) => lessons.every((l) => done.includes(l.slug));

/** Rank earned from how many lessons are cleared: a world's rank once all its lessons pass. */
export function rank(done: string[]): string {
  let r = 'Civilian';
  for (const w of WORLDS) {
    if (lessonsIn(w.id).every((l) => done.includes(l.slug))) r = w.level;
    else break;
  }
  return isCertified(done) ? 'Certified Degen' : r;
}

export const isCertified = (done: string[]) => allLessons(done) && done.includes(EXAM);

/** Lessons open in order: the first is always open, each next one once the one before is passed. */
export function isOpen(slug: string, done: string[]) {
  const i = lessons.findIndex((l) => l.slug === slug);
  return i === 0 || (i > 0 && done.includes(lessons[i - 1]!.slug));
}

/** Quiz pass mark: 3 of 4. */
export const PASS = 0.75;
