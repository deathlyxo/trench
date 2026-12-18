import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Quiz, { type Question } from '../../../../components/Quiz';
import ReadProgress from '../../../../components/ReadProgress';
import { LessonGate, LessonSteps, NextLink } from '../../../../components/LessonGate';
import { lessonsIn, worldOf } from '../../../../lib/camp';
import lessons from '../../../../../../content/academy/lessons.json';
import quizzes from '../../../../../../content/academy/quizzes.json';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return lessons.map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const lesson = lessons.find((l) => l.slug === slug);
  return lesson ? { title: lesson.title, description: lesson.summary } : {};
}

export default async function Lesson({ params }: Props) {
  const { slug } = await params;
  const i = lessons.findIndex((l) => l.slug === slug);
  if (i < 0) notFound();
  const { default: Content } = await import(`../../../../../../content/academy/${slug}.mdx`);
  const lesson = lessons[i]!;
  const world = worldOf(slug)!;
  const siblings = lessonsIn(world.id);
  const prev = lessons[i - 1];
  const next = lessons[i + 1];
  const questions = (quizzes as Record<string, Question[]>)[slug] ?? [];

  return (
    <div className="lesson" style={{ '--tint': world.tint } as React.CSSProperties}>
      <ReadProgress />
      <header className="lesson-hero">
        <div className="lesson-hero-text">
          <p className="lesson-crumbs">
            <Link href="/academy/">Boot Camp</Link>
            <span aria-hidden>›</span>
            <span>{world.name}</span>
          </p>
          <h1>{lesson.title}</h1>
          <p className="lesson-summary">{lesson.summary}</p>
          <ul className="lesson-chips">
            <li>Lesson {i + 1} of {lessons.length}</li>
            <li>{lesson.minutes} min read</li>
            <li>{questions.length}-question quiz</li>
          </ul>
          <LessonSteps slug={slug} label={`${world.name} lessons`} steps={siblings.map((s) => ({ slug: s.slug, title: s.title }))} />
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="lesson-art" src={world.art} alt="" />
      </header>
      <LessonGate slug={slug}>
      <article className="prose">
        <Content />
      </article>
      <Quiz slug={slug} questions={questions} next={next && { slug: next.slug, title: next.title }} />
      <nav className="lesson-nav" aria-label="Lessons">
        {prev && (
          <Link href={`/academy/${prev.slug}/`}>
            Previous<strong>{prev.title}</strong>
          </Link>
        )}
        <NextLink slug={slug} next={next && { slug: next.slug, title: next.title }} />
      </nav>
      </LessonGate>
    </div>
  );
}
