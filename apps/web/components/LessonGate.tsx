'use client';
import Link from 'next/link';
import Icon from './Icon';
import { isOpen } from '../lib/camp';
import { useDone } from '../lib/useDone';
import lessons from '../../../content/academy/lessons.json';

type Step = { slug: string; title: string };

/** The world's lessons as big steps: passed, here, open or locked. */
export function LessonSteps({ slug, steps, label }: { slug: string; steps: Step[]; label: string }) {
  const done = useDone() ?? [];
  return (
    <ol className="lesson-steps" aria-label={label}>
      {steps.map((s) => {
        const n = lessons.findIndex((l) => l.slug === s.slug) + 1;
        const passed = done.includes(s.slug);
        const state = s.slug === slug ? 'on' : passed ? 'done' : isOpen(s.slug, done) ? 'open' : 'locked';
        const body = (
          <>
            <span className="lesson-step-n">{passed ? <Icon name="check" size={16} /> : state === 'locked' ? <Icon name="lock" size={15} /> : n}</span>
            <span className="lesson-step-t">{s.title}</span>
          </>
        );
        return (
          <li key={s.slug} className={state}>
            {state === 'locked' || state === 'on' ? <span aria-current={state === 'on' ? 'step' : undefined} title={state === 'locked' ? 'Pass the lesson before to open this one' : undefined}>{body}</span> : <Link href={`/academy/${s.slug}/`}>{body}</Link>}
          </li>
        );
      })}
    </ol>
  );
}

/** Shows the lesson only once the one before it is passed; otherwise points back to where to carry on. */
export function LessonGate({ slug, children }: { slug: string; children: React.ReactNode }) {
  const done = useDone();
  if (!done) return <div className="lesson-wait" />;
  if (isOpen(slug, done)) return <>{children}</>;
  const resume = lessons.find((l) => !done.includes(l.slug)) ?? lessons[0]!;
  return (
    <div className="lesson-locked">
      <span className="lesson-locked-icon"><Icon name="lock" size={26} /></span>
      <b>This lesson is locked</b>
      <p>Boot Camp goes in order. Pass the quiz on the lesson before this one to open it.</p>
      <Link className="btn btn-primary" href={`/academy/${resume.slug}/`}>Carry on with {resume.title}</Link>
    </div>
  );
}

/** Next lesson link, only once this one is passed. */
export function NextLink({ slug, next }: { slug: string; next?: Step }) {
  const done = useDone() ?? [];
  if (!next) return null;
  if (!done.includes(slug)) return <span className="lesson-nav-locked">Next<strong><Icon name="lock" size={14} /> Pass the quiz to unlock</strong></span>;
  return <Link href={`/academy/${next.slug}/`}>Next<strong>{next.title}</strong></Link>;
}
