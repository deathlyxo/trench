import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import lessons from '../../../content/academy/lessons.json';
import quizzes from '../../../content/academy/quizzes.json';
import { EXAM, WORLDS, isCertified, lessonsIn, rank } from './camp';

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
    const town = lessonsIn('the-trenches').map((l) => l.slug);
    expect(rank([])).toBe('Civilian');
    expect(rank(town.slice(0, 3))).toBe('Civilian');
    expect(rank(town)).toBe('Recruit');
    expect(rank([...town, ...lessonsIn('no-mans-land').map((l) => l.slug)])).toBe('Recruit'); // skipping a world doesn't count
    const all = lessons.map((l) => l.slug);
    expect(rank(all)).toBe('General'); // every lesson, but not the final exam yet
    expect(isCertified(all)).toBe(false);
    expect(isCertified([...all, EXAM])).toBe(true);
    expect(rank([...all, EXAM])).toBe('Certified Degen');
    expect(isCertified([...all.slice(1), EXAM])).toBe(false);
  });
});

describe('final exam draw', async () => {
  const { drawExam } = await import('../components/FinalExam');
  it('draws distinct questions and keeps each answer pointing at the right option after shuffling', () => {
    const pool = Object.values(quizzes as Record<string, { q: string; options: string[]; answer: number; why: string }[]>).flat();
    const key = new Map(pool.map((q) => [q.q, q.options[q.answer]]));
    for (let run = 0; run < 25; run++) {
      const exam = drawExam(pool, 20);
      expect(new Set(exam.map((q) => q.q)).size).toBe(20);
      for (const q of exam) expect(q.options[q.answer]).toBe(key.get(q.q));
    }
  });
});

describe('lesson order', async () => {
  const { isOpen } = await import('./camp');
  it('opens the first lesson, and each next one only after the one before is passed', () => {
    expect(isOpen('what-is-a-memecoin', [])).toBe(true);
    expect(isOpen('wallets-and-terminals', [])).toBe(false);
    expect(isOpen('wallets-and-terminals', ['what-is-a-memecoin'])).toBe(true);
    expect(isOpen('bonding-curves', ['what-is-a-memecoin'])).toBe(false);
    expect(isOpen('not-a-lesson', ['what-is-a-memecoin'])).toBe(false);
  });
});
