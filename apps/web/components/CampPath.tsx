'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import lessons from '../../../content/academy/lessons.json';
import { readStreak } from '../lib/streak';
import Icon from './Icon';

/** Boot Camp as a path of stops, Duolingo style. Finished lessons light up; the next one pulses. */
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
