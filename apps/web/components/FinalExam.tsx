'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import lessons from '../../../content/academy/lessons.json';
import quizzes from '../../../content/academy/quizzes.json';
import { EXAM, EXAM_SIZE, allLessons } from '../lib/camp';
import { syncProgress } from '../lib/progress';
import { finishLesson, readStreak } from '../lib/streak';
import Celebrate from './Celebrate';
import { QuizRunner, type Question } from './Quiz';

const POOL = Object.values(quizzes as Record<string, Question[]>).flat();

function shuffle<T>(a: T[]): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j]!, b[i]!];
  }
  return b;
}

/** A fresh exam: EXAM_SIZE questions drawn from every lesson, answers in a new order each time. */
export function drawExam(pool: Question[] = POOL, size = EXAM_SIZE): Question[] {
  return shuffle(pool).slice(0, size).map((q) => {
    const order = shuffle(q.options.map((_, i) => i));
    return { ...q, options: order.map((i) => q.options[i]!), answer: order.indexOf(q.answer) };
  });
}

/** The final exam: random questions from all sixteen lessons, every one must be right. Passing it certifies you. */
export default function FinalExam() {
  const [done, setDone] = useState<string[] | null>(null);
  const [exam, setExam] = useState<Question[] | null>(null);
  const [run, setRun] = useState(0);
  const [result, setResult] = useState<{ right: number; passed: boolean } | null>(null);
  useEffect(() => {
    const load = () => setDone(readStreak().done);
    load();
    void syncProgress().then(load);
  }, []);
  if (!done) return null;

  const cleared = lessons.filter((l) => done.includes(l.slug)).length;
  const start = () => {
    setExam(drawExam());
    setResult(null);
    setRun((r) => r + 1);
  };
  const end = (right: number) => {
    const passed = right === exam!.length;
    if (passed) {
      finishLesson(EXAM);
      void syncProgress([EXAM]);
    }
    setResult({ right, passed });
  };

  return (
    <div className="exam">
      <header className="exam-head">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/camp/medal.webp" alt="" className={allLessons(done) ? '' : 'locked'} />
        <div>
          <p className="lesson-crumbs"><Link href="/academy/">Boot Camp</Link><span aria-hidden>›</span><span>Final exam</span></p>
          <h1>The final exam</h1>
          <p>
            {EXAM_SIZE} questions drawn at random from all {lessons.length} lessons, in a new order every time. One wrong answer ends
            the exam. Full marks makes you a Certified Degen.
          </p>
        </div>
      </header>

      {!allLessons(done) ? (
        <div className="exam-locked">
          <b>Locked until every lesson is cleared</b>
          <div className="camp-bar"><i style={{ width: `${(cleared / lessons.length) * 100}%` }} /></div>
          <span className="num muted">{cleared} of {lessons.length} lessons cleared</span>
          <Link href="/academy/" className="btn btn-glass">Back to the map</Link>
        </div>
      ) : result?.passed ? (
        <Celebrate kind="fire" title="Certified Degen!" action={<Link href="/academy/certificate/" className="btn btn-glass">Claim your certificate</Link>}>
          {result.right}/{EXAM_SIZE}, not a single slip. Your certificate and profile ring are ready.
        </Celebrate>
      ) : result ? (
        <Celebrate kind="rugged" title={`Rugged on question ${result.right + 1}`} action={<button type="button" className="btn btn-glass" onClick={start}>Take a new exam</button>}>
          {result.right} right before the slip. Every attempt draws a different set, so read the explanation above and go again.
        </Celebrate>
      ) : exam ? (
        <QuizRunner key={run} questions={exam} suddenDeath onEnd={end} />
      ) : (
        <div className="quiz quiz-intro exam-intro">
          <span className="quiz-badge" aria-hidden>★</span>
          <div>
            <b>{done.includes(EXAM) ? 'You have passed this. Fancy another run?' : 'Ready when you are'}</b>
            <span>No time limit. Take your time on each one: a single mistake sends you back to the start.</span>
          </div>
          <button type="button" className="btn btn-primary btn-lg" onClick={start}>Start the exam</button>
        </div>
      )}
    </div>
  );
}
