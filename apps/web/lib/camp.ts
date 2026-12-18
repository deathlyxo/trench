import lessons from '../../../content/academy/lessons.json';

export type Lesson = (typeof lessons)[number];

/** Boot Camp's four worlds, easiest first. Each holds four lessons from lessons.json. */
export const WORLDS = [
  { id: 'trench-town', name: 'Trench Town', level: 'Recruit', art: '/camp/town.webp', tint: '#3ddc84', blurb: 'What a memecoin is, the tools, and your first paper trade.' },
  { id: 'pump-valley', name: 'Pump Valley', level: 'Private', art: '/camp/valley.webp', tint: '#8cf04f', blurb: 'How launches are priced, how pools move, and why coins pump.' },
  { id: 'rug-swamp', name: 'Rug Swamp', level: 'Sergeant', art: '/camp/swamp.webp', tint: '#ff6b6b', blurb: 'Rugs, bundles, fake volume and the scams that work on people.' },
  { id: 'whale-peaks', name: 'Whale Peaks', level: 'General', art: '/camp/peaks.webp', tint: '#5fd3ff', blurb: 'Sizing, timing, tracking wallets and keeping your head.' },
] as const;

export type World = (typeof WORLDS)[number];

export const lessonsIn = (world: string): Lesson[] => lessons.filter((l) => l.world === world);
export const worldOf = (slug: string) => WORLDS.find((w) => w.id === lessons.find((l) => l.slug === slug)?.world);

/** Rank earned from how many lessons are cleared: a world's rank once all its lessons pass. */
export function rank(done: string[]): string {
  let r = 'Civilian';
  for (const w of WORLDS) {
    if (lessonsIn(w.id).every((l) => done.includes(l.slug))) r = w.level;
    else break;
  }
  return done.length === lessons.length ? 'Certified Degen' : r;
}

export const isCertified = (done: string[]) => lessons.every((l) => done.includes(l.slug));

/** Quiz pass mark: 3 of 4. */
export const PASS = 0.75;
