'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { PASS, allLessons, lessonsIn, rank, worldOf } from '../lib/camp';
import { finishLesson, readStreak } from '../lib/streak';
import { syncProgress } from '../lib/progress';
import Celebrate from './Celebrate';

export type Question = { q: string; options: string[]; answer: number; why: string };

/**
 * Plays a set of questions one at a time with instant feedback. Keys 1–4 or A–D answer, Enter moves on.
 * suddenDeath ends the run at the first wrong answer (after showing why).
 */
export function QuizRunner({ questions, suddenDeath, onEnd }: { questions: Question[]; suddenDeath?: boolean; onEnd: (right: number) => void }) {
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [right, setRight] = useState(0);
  const [combo, setCombo] = useState(0);
  const total = questions.length;
  const q = questions[step]!;
  const wrong = picked !== null && picked !== q.answer;
  const last = step + 1 === total || Boolean(suddenDeath && wrong);

  const choose = useCallback(
    (i: number) => {
      if (picked !== null || i >= q.options.length) return;
      setPicked(i);
      if (i === q.answer) {
        setRight((r) => r + 1);
        setCombo((c) => c + 1);
      } else setCombo(0);
    },
    [picked, q],
  );
  const advance = useCallback(() => {
    if (picked === null) return;
    if (last) return onEnd(right);
    setPicked(null);
    setStep((s) => s + 1);
  }, [picked, last, right, onEnd]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return;
      const k = e.key.toLowerCase();
      const n = '1234'.includes(k) ? '1234'.indexOf(k) : 'abcd'.indexOf(k);
      if (k.length === 1 && n >= 0) choose(n);
      else if (e.key === 'Enter' && picked !== null) {
        e.preventDefault();
        advance();
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [choose, advance, picked]);

  return (
    <div className="quiz" aria-live="polite">
      <div className="quiz-top">
        <span className="quiz-count num">Question {step + 1} of {total}</span>
        {combo >= 2 && <span key={combo} className="quiz-combo">🔥 {combo} in a row</span>}
        <span className="quiz-score num">{right} right</span>
      </div>
      <div className="quiz-pips" aria-hidden>
        {questions.map((_, i) => <i key={i} className={i < step ? 'done' : i === step ? 'on' : ''} />)}
      </div>
      <div key={step} className="quiz-card swap-in">
        <p className="quiz-q">{q.q}</p>
        <div className="quiz-options">
          {q.options.map((o, i) => {
            const state = picked === null ? '' : i === q.answer ? 'right' : i === picked ? 'wrong' : 'dim';
            return (
              <button key={i} type="button" className={`quiz-opt ${state}`} onClick={() => choose(i)} disabled={picked !== null}>
                <span className="quiz-key">{String.fromCharCode(65 + i)}</span>
                <span>{o}</span>
              </button>
            );
          })}
        </div>
        {picked !== null && (
          <div className={`quiz-why ${wrong ? 'wrong' : 'right'}`}>
            <p>
              <b>{wrong ? (suddenDeath ? 'Wrong answer: exam over.' : 'Not quite.') : 'Correct!'}</b> {q.why}
            </p>
            <button type="button" className="btn btn-primary" onClick={advance} autoFocus>
              {last ? 'See my result' : 'Next question'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The quiz after a lesson: 3 of 4 right clears it. */
export default function Quiz({ slug, questions, next }: { slug: string; questions: Question[]; next?: { slug: string; title: string } }) {
  const [run, setRun] = useState(0); // 0 = intro, then one per attempt
  const [result, setResult] = useState<{ right: number; done: string[] } | null>(null);
  const [already, setAlready] = useState(false);
  useEffect(() => setAlready(readStreak().done.includes(slug)), [slug]);
  const total = questions.length;
  const need = Math.ceil(total * PASS);
  if (!total) return null;

  const end = (right: number) => {
    const passed = right >= need;
    if (passed) void syncProgress([slug]);
    setResult({ right, done: passed ? finishLesson(slug).done : readStreak().done });
  };
  const again = () => {
    setResult(null);
    setRun((r) => r + 1);
  };

  let body: ReactNode;
  if (result && result.right < need)
    body = (
      <Celebrate kind="rugged" title={`You got rugged: ${result.right}/${total}`} action={<button type="button" className="btn btn-glass" onClick={again}>Try the quiz again</button>}>
        You need {need} right to clear this lesson. Skim the sections you missed, then have another go.
      </Celebrate>
    );
  else if (result) {
    const world = worldOf(slug)!;
    const worldDone = lessonsIn(world.id).every((l) => result.done.includes(l.slug));
    const examOpen = allLessons(result.done);
    body = (
      <Celebrate
        kind="fire"
        title={worldDone ? `${world.name} cleared!` : `Lesson cleared: ${result.right}/${total}`}
        action={
          examOpen ? <Link href="/academy/final-exam/" className="btn btn-glass">Take the final exam</Link>
          : next ? <Link href={`/academy/${next.slug}/`} className="btn btn-glass">Next: {next.title}</Link>
          : <Link href="/academy/" className="btn btn-glass">Back to the map</Link>
        }
      >
        {examOpen ? 'Every lesson done. The final exam stands between you and Certified Degen.'
          : worldDone ? `You're now ranked ${rank(result.done)}. The next world is open on the map.`
          : 'Counted towards your Boot Camp progress and your daily streak.'}
      </Celebrate>
    );
  } else if (run === 0)
    body = (
      <div className="quiz quiz-intro">
        <span className="quiz-badge" aria-hidden>?</span>
        <div>
          <b>Check what stuck</b>
          <span>
            {total} quick questions. Get {need} right to clear the lesson{already ? '. You have passed it before' : ''}.
          </span>
        </div>
        <button type="button" className="btn btn-primary btn-lg" onClick={again}>Start the quiz</button>
      </div>
    );
  else body = <QuizRunner key={run} questions={questions} onEnd={end} />;

  return <section className="quiz-wrap" aria-label="Lesson quiz">{body}</section>;
}
