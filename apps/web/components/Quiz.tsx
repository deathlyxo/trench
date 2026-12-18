'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PASS, isCertified, lessonsIn, rank, worldOf } from '../lib/camp';
import { finishLesson, readStreak } from '../lib/streak';
import { syncProgress } from '../lib/progress';
import Celebrate from './Celebrate';

export type Question = { q: string; options: string[]; answer: number; why: string };

/** End-of-lesson quiz: one question at a time with instant feedback. Passing clears the lesson. */
export default function Quiz({ slug, questions, next }: { slug: string; questions: Question[]; next?: { slug: string; title: string } }) {
  const [step, setStep] = useState(-1); // -1 intro, questions.length = result
  const [picked, setPicked] = useState<number | null>(null);
  const [right, setRight] = useState(0);
  const [already, setAlready] = useState(false);
  const [result, setResult] = useState<{ passed: boolean; done: string[] } | null>(null);
  useEffect(() => setAlready(readStreak().done.includes(slug)), [slug]);

  const total = questions.length;
  if (!total) return null;
  const q = questions[step];

  const choose = (i: number) => {
    if (picked !== null || !q) return;
    setPicked(i);
    if (i === q.answer) setRight((r) => r + 1);
  };
  const advance = () => {
    const n = step + 1;
    setPicked(null);
    setStep(n);
    if (n === total) {
      const passed = right / total >= PASS;
      if (passed) void syncProgress([slug]);
      setResult({ passed, done: passed ? finishLesson(slug).done : readStreak().done });
    }
  };
  const retry = () => {
    setStep(0);
    setRight(0);
    setPicked(null);
    setResult(null);
  };

  if (result) {
    const world = worldOf(slug);
    const worldDone = world && lessonsIn(world.id).every((l) => result.done.includes(l.slug));
    if (!result.passed)
      return (
        <Celebrate kind="rugged" title={`You got rugged: ${right}/${total}`} action={<button type="button" className="btn btn-glass" onClick={retry}>Try the quiz again</button>}>
          You need {Math.ceil(total * PASS)} right to clear this lesson. Skim the sections you missed, then have another go.
        </Celebrate>
      );
    const cert = isCertified(result.done);
    return (
      <Celebrate
        kind="fire"
        title={cert ? 'Certified Degen!' : worldDone ? `${world!.name} cleared!` : `Lesson cleared: ${right}/${total}`}
        action={
          cert ? <Link href="/academy/certificate/" className="btn btn-glass">Claim your certificate</Link>
          : next ? <Link href={`/academy/${next.slug}/`} className="btn btn-glass">Next: {next.title}</Link>
          : <Link href="/academy/" className="btn btn-glass">Back to the map</Link>
        }
      >
        {cert ? 'Every world cleared. Your certificate and profile border are ready.'
          : worldDone ? `You're now ranked ${rank(result.done)}. The next world is open on the map.`
          : 'Counted towards your Boot Camp progress and your daily streak.'}
      </Celebrate>
    );
  }

  if (step < 0)
    return (
      <div className="quiz quiz-intro">
        <div>
          <b>Quiz time</b>
          <span>{total} questions. Get {Math.ceil(total * PASS)} right to clear the lesson{already ? ' (you have passed it before)' : ''}.</span>
        </div>
        <button type="button" className="btn btn-primary btn-lg" onClick={() => setStep(0)}>Start the quiz</button>
      </div>
    );

  return (
    <div className="quiz" aria-live="polite">
      <div className="quiz-pips" aria-label={`Question ${step + 1} of ${total}`}>
        {questions.map((_, i) => <i key={i} className={i < step ? 'done' : i === step ? 'on' : ''} />)}
      </div>
      <div key={step} className="quiz-card swap-in">
        <p className="quiz-q">{q!.q}</p>
        <div className="quiz-options">
          {q!.options.map((o, i) => {
            const state = picked === null ? '' : i === q!.answer ? 'right' : i === picked ? 'wrong' : 'dim';
            return (
              <button key={i} type="button" className={`quiz-opt ${state}`} onClick={() => choose(i)} disabled={picked !== null}>
                <span className="quiz-key">{String.fromCharCode(65 + i)}</span>
                {o}
              </button>
            );
          })}
        </div>
        {picked !== null && (
          <div className={`quiz-why ${picked === q!.answer ? 'right' : 'wrong'}`}>
            <b>{picked === q!.answer ? 'Correct.' : 'Not quite.'}</b> {q!.why}
            <button type="button" className="btn btn-primary" onClick={advance}>{step + 1 === total ? 'See my score' : 'Next question'}</button>
          </div>
        )}
      </div>
    </div>
  );
}
