'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { finishLesson, readStreak } from '../lib/streak';
import Celebrate from './Celebrate';

export default function LessonDone({ slug, next }: { slug: string; next?: { slug: string; title: string } }) {
  const [streak, setStreak] = useState<number | null>(null);
  const [already, setAlready] = useState(false);
  useEffect(() => setAlready(readStreak().done.includes(slug)), [slug]);

  if (streak !== null)
    return (
      <Celebrate
        kind="fire"
        title={streak > 1 ? `${streak}-day streak!` : 'Lesson cleared!'}
        action={next ? <Link href={`/academy/${next.slug}/`} className="btn btn-glass">Next: {next.title}</Link> : <Link href="/coins/" className="btn btn-glass">Find a coin to practise on</Link>}
      >
        {streak > 1 ? "You've finished a lesson every day. Come back tomorrow to keep it going." : 'Your streak has started. Finish a lesson tomorrow to keep it alive.'}
      </Celebrate>
    );

  return (
    <div className="lesson-done">
      <button type="button" className="btn btn-primary btn-lg" onClick={() => setStreak(finishLesson(slug).count)}>
        {already ? 'Finish again' : 'Finish lesson'}
      </button>
      <span className="muted">{already ? "You've finished this one before." : 'Counts towards your daily streak.'}</span>
    </div>
  );
}
