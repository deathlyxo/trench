import type { Metadata } from 'next';
import Link from 'next/link';
import lessons from '../../../../content/academy/lessons.json';

export const metadata: Metadata = {
  title: 'Academy',
  description: 'Boot Camp: six short lessons on memecoins, rugs, sizing and timing, each ending in a paper-trading mission.',
};

export default function Academy() {
  const total = lessons.reduce((s, l) => s + l.minutes, 0);
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Boot Camp</h1>
        <p>
          Six lessons, about {total} minutes in all. Read them in order: each one ends with a mission you complete by
          paper trading, and the coach in the panel refers back to them when it spots a mistake.
        </p>
      </div>
      <ol className="lessons">
        {lessons.map((l) => (
          <li key={l.slug}>
            <Link href={`/academy/${l.slug}/`}>
              <div>
                <h3>{l.title}</h3>
                <p>{l.summary}</p>
              </div>
              <span className="mins">{l.minutes} min</span>
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
}
