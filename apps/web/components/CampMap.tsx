'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import lessons from '../../../content/academy/lessons.json';
import { WORLDS, allLessons, isCertified, isOpen, lessonsIn, rank } from '../lib/camp';
import { readStreak } from '../lib/streak';
import { syncProgress } from '../lib/progress';
import Icon from './Icon';

/** Boot Camp as a game map: four worlds joined by a trail, each with four lesson stops. */
export default function CampMap() {
  const [done, setDone] = useState<string[]>([]);
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => {
    const sync = () => setDone(readStreak().done);
    sync();
    void syncProgress();
    window.addEventListener('trench-streak', sync);
    return () => window.removeEventListener('trench-streak', sync);
  }, []);

  const cleared = lessons.filter((l) => done.includes(l.slug)).length;
  const pct = Math.round((cleared / lessons.length) * 100);
  const nextLesson = lessons.find((l) => !done.includes(l.slug));
  const current = WORLDS.find((w) => w.id === nextLesson?.world) ?? WORLDS[WORLDS.length - 1]!;
  const world = WORLDS.find((w) => w.id === pick) ?? current;
  const stops = lessonsIn(world.id);
  const certified = isCertified(done);
  const examOpen = allLessons(done);

  return (
    <div className="camp">
      <header className="camp-head">
        <div>
          <h1>Boot Camp</h1>
          <p>Climb out of the trenches to an all-time high: four worlds, sixteen lessons, each ending in a quiz. Clear them all, then ace the final exam to become a Certified Degen.</p>
        </div>
        <div className="camp-progress" aria-label={`${cleared} of ${lessons.length} lessons cleared`}>
          <div className="camp-progress-top">
            <span className="camp-rank">{rank(done)}</span>
            <span className="num">{cleared}/{lessons.length} · {pct}%</span>
          </div>
          <div className="camp-bar"><i style={{ width: `${pct}%` }} /></div>
        </div>
        <Link
          href={certified ? '/academy/certificate/' : '/academy/final-exam/'}
          className={`camp-cert${certified ? ' won' : examOpen ? ' ready' : ''}`}
          title={certified ? 'View your certificate' : examOpen ? 'Every lesson cleared: take the final exam' : 'Clear every lesson to open the final exam'}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/camp/medal.webp" alt="" />
          <span>{certified ? 'Your certificate' : examOpen ? 'Final exam' : 'Final exam locked'}</span>
        </Link>
      </header>

      <div className="camp-worlds" role="tablist" aria-label="Worlds">
        <svg className="camp-trail" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden>
          <path d="M 60 70 C 180 10, 260 110, 375 60 S 560 10, 625 62 S 820 115, 940 55" pathLength={100} />
          <path className="lit" d="M 60 70 C 180 10, 260 110, 375 60 S 560 10, 625 62 S 820 115, 940 55" pathLength={100} style={{ strokeDasharray: `${pct} 100` }} />
        </svg>
        {WORLDS.map((w, i) => {
          const ls = lessonsIn(w.id);
          const n = ls.filter((l) => done.includes(l.slug)).length;
          const state = n === ls.length ? 'done' : w.id === current.id ? 'here' : 'later';
          return (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={w.id === world.id}
              className={`camp-world ${state}${w.id === world.id ? ' on' : ''}`}
              style={{ '--tint': w.tint, '--i': i } as React.CSSProperties}
              onClick={() => setPick(w.id)}
            >
              <span className="camp-island">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.art} alt="" draggable={false} />
                {state === 'here' && <span className="camp-pin" aria-hidden>You are here</span>}
              </span>
              <span className="camp-world-name">{w.name}</span>
              <span className="camp-world-meta">
                {w.level} · {n}/{ls.length}
                {state === 'done' && <Icon name="check" size={14} />}
              </span>
              <span className="camp-dots" aria-hidden>
                {ls.map((l) => <i key={l.slug} className={done.includes(l.slug) ? 'on' : ''} />)}
              </span>
            </button>
          );
        })}
      </div>

      <section key={world.id} className="camp-stage swap-in" style={{ '--tint': world.tint } as React.CSSProperties} aria-label={world.name}>
        <div className="camp-stage-head">
          <h2>{world.name}</h2>
          <p>{world.blurb}</p>
        </div>
        <ol className="camp-stops">
          {stops.map((l, i) => {
            const state = done.includes(l.slug) ? 'done' : l.slug === nextLesson?.slug ? 'next' : isOpen(l.slug, done) ? 'todo' : 'locked';
            const num = lessons.indexOf(l) + 1;
            return (
              <li key={l.slug} className={`camp-stop ${state}`} style={{ '--i': i } as React.CSSProperties}>
                {(() => { const inner = (<>
                  <span className="camp-node">
                    {state === 'done' ? <Icon name="check" size={26} /> : state === 'locked' ? <Icon name="lock" size={22} /> : <span className="num">{num}</span>}
                    {state === 'next' && <span className="camp-go">Start</span>}
                  </span>
                  <b>{l.title}</b>
                  <span className="camp-sum">{l.summary}</span>
                  <span className="camp-meta">{state === 'locked' ? 'Locked: pass the lesson before' : `${l.minutes} min + quiz${state === 'done' ? ' · passed' : ''}`}</span>
                </>);
                return state === 'locked' ? <a aria-disabled="true">{inner}</a> : <Link href={`/academy/${l.slug}/`}>{inner}</Link>; })()}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
