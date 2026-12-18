import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import lessons from '../../../content/academy/lessons.json';
import quizzes from '../../../content/academy/quizzes.json';
import { WORLDS, isCertified, lessonsIn, rank } from './camp';

describe('Boot Camp content', () => {
  it('puts every lesson in a world, four each, with an MDX file and a 4-question quiz', () => {
    for (const w of WORLDS) expect(lessonsIn(w.id)).toHaveLength(4);
    for (const l of lessons) {
      expect(existsSync(new URL(`../../../content/academy/${l.slug}.mdx`, import.meta.url))).toBe(true);
      const qs = (quizzes as Record<string, { options: string[]; answer: number }[]>)[l.slug]!;
      expect(qs).toHaveLength(4);
      for (const q of qs) expect(q.answer).toBeLessThan(q.options.length);
    }
  });

  it('ranks by whole worlds cleared, in order', () => {
    const town = lessonsIn('trench-town').map((l) => l.slug);
    expect(rank([])).toBe('Civilian');
    expect(rank(town.slice(0, 3))).toBe('Civilian');
    expect(rank(town)).toBe('Recruit');
    expect(rank([...town, ...lessonsIn('rug-swamp').map((l) => l.slug)])).toBe('Recruit'); // skipping a world doesn't count
    const all = lessons.map((l) => l.slug);
    expect(rank(all)).toBe('Certified Degen');
    expect(isCertified(all)).toBe(true);
    expect(isCertified(all.slice(1))).toBe(false);
  });
});
