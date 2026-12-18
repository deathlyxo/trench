'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import all from '../../../content/academy/lessons.json';

const lessons = all.filter((l) => l.world === 'the-trenches');
import { readStreak } from '../lib/streak';
import Icon from './Icon';

/** The first Boot Camp world as a path of stops, for the landing page. Finished lessons light up; the next one pulses. */
export default function CampPath() {
  const [done, setDone] = useState<string[]>([]);
  useEffect(() => setDone(readStreak().done), []);
  const next = lessons.findIndex((l) => !done.includes(l.slug));

  return (
    <ol className="path">
      {lessons.map((l, i) => {
        const state = done.includes(l.slug) ? 'done' : i === next ? 'next' : 'todo';
        return (
          <li key={l.slug} className={`stop ${state}`}>
            <Link href={`/academy/${l.slug}/`}>
              <span className="stop-node" aria-hidden>
                {state === 'done' ? <Icon name="check" size={26} /> : <span className="num">{i + 1}</span>}
              </span>
              <span className="stop-card">
                <b>{l.title}</b>
                <span>{l.summary}</span>
                <span className="stop-meta">
                  {l.minutes} min{state === 'done' ? ', finished' : state === 'next' ? ', up next' : ''}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
