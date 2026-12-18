import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import lessons from '../../content/academy/lessons.json';
import { as, createDb, newUser } from './db.ts';

let db: PGlite;
const slugs = lessons.map((l) => l.slug);

async function trader(handle: string, isPublic = true) {
  const user = await newUser(db);
  await as(db, { user }, `insert into profiles (user_id, handle, is_public) values ($1, $2, $3)`, [user, handle, isPublic]);
  return user;
}
const pass = (user: string, s: string[]) => as<{ p: string[] }>(db, { user }, `select pass_lessons($1) p`, [s]);
const certified = (who: { user: string } | 'anon', handle: string) =>
  as<{ c: Date | null }>(db, who, `select certified_at($1) c`, [handle]).then((r) => r[0]!.c);

beforeAll(async () => {
  db = await createDb();
});

describe('boot camp progress', () => {
  it('knows the same lessons as the site', async () => {
    const [{ l }] = await as<{ l: string[] }>(db, 'anon', `select boot_camp_lessons() l`);
    expect(l).toEqual(slugs);
  });

  it('records passes once, ignores unknown lessons, and only for the signed-in trader', async () => {
    const user = await trader('student');
    await pass(user, [slugs[0]!, 'made-up-lesson']);
    const [{ p }] = await pass(user, [slugs[0]!, slugs[1]!]);
    expect(p).toEqual([slugs[0], slugs[1]]);
    await expect(as(db, 'anon', `select pass_lessons($1)`, [[slugs[2]]])).rejects.toThrow(/permission denied/);
    await expect(as(db, { user }, `insert into lesson_passes (user_id, slug) values ($1, $2)`, [user, slugs[3]])).rejects.toThrow();
    const other = await trader('peeker');
    expect(await as(db, { user: other }, `select * from lesson_passes`)).toEqual([]);
  });

  it('certifies after every lesson and the final exam, visible to all only on public profiles', async () => {
    const grad = await trader('grad');
    await pass(grad, [...slugs.slice(0, -1), 'final-exam']);
    expect(await certified('anon', 'grad')).toBeNull();
    await pass(grad, slugs);
    expect(await certified('anon', 'grad')).toBeInstanceOf(Date);
    const almost = await trader('almost');
    await pass(almost, slugs);
    expect(await certified('anon', 'almost')).toBeNull(); // lessons alone aren't enough
    expect(await certified('anon', 'GRAD')).toBeInstanceOf(Date);

    const shy = await trader('shy', false);
    await pass(shy, [...slugs, 'final-exam']);
    expect(await certified('anon', 'shy')).toBeNull();
    expect(await certified({ user: shy }, 'shy')).toBeInstanceOf(Date);
  });
});
