import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Quiz, { type Question } from '../../../../components/Quiz';
import { worldOf } from '../../../../lib/camp';
import quizzes from '../../../../../../content/academy/quizzes.json';
import lessons from '../../../../../../content/academy/lessons.json';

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
  const prev = lessons[i - 1];
  const next = lessons[i + 1];

  return (
    <div className="lesson">
      <p className="lesson-meta">
        <Link href="/academy/">Boot Camp</Link> · {worldOf(slug)?.name} · lesson {i + 1} of {lessons.length} · {lessons[i]!.minutes} min
      </p>
      <article className="prose">
        <Content />
      </article>
      <Quiz slug={slug} questions={(quizzes as Record<string, Question[]>)[slug] ?? []} next={next && { slug: next.slug, title: next.title }} />
      <nav className="lesson-nav" aria-label="Lessons">
        {prev && (
          <Link href={`/academy/${prev.slug}/`}>
            Previous<strong>{prev.title}</strong>
          </Link>
        )}
        {next && (
          <Link href={`/academy/${next.slug}/`}>
            Next<strong>{next.title}</strong>
          </Link>
        )}
      </nav>
    </div>
  );
}
