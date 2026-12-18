'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import lessons from '../../../content/academy/lessons.json';
import { WORLDS, isCertified } from '../lib/camp';
import { readStreak } from '../lib/streak';
import { useMe } from '../lib/useMe';

const KEY = 'trench.cert'; // date first earned, kept so the certificate doesn't change each visit

export default function Certificate() {
  const me = useMe();
  const [done, setDone] = useState<string[] | null>(null);
  const [earned, setEarned] = useState('');
  useEffect(() => {
    const d = readStreak().done;
    setDone(d);
    if (!isCertified(d)) return;
    const at = localStorage.getItem(KEY) ?? new Date().toISOString();
    localStorage.setItem(KEY, at);
    setEarned(new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }));
  }, []);

  if (done === null) return null;
  const cleared = lessons.filter((l) => done.includes(l.slug)).length;

  if (!isCertified(done))
    return (
      <div className="cert-locked">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/camp/medal.webp" alt="" />
        <h1>Certified Degen</h1>
        <p>Pass the quiz in every lesson across all four worlds to earn this certificate and a glowing border around your profile picture.</p>
        <div className="camp-bar"><i style={{ width: `${(cleared / lessons.length) * 100}%` }} /></div>
        <p className="num muted">{cleared} of {lessons.length} lessons cleared</p>
        <Link href="/academy/" className="btn btn-primary">Back to the map</Link>
      </div>
    );

  const name = me?.handle ? `@${me.handle}` : 'Trench trainee';
  return (
    <div className="cert-wrap">
      <article className="cert">
        <div className="cert-shine" aria-hidden />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="cert-medal" src="/camp/medal.webp" alt="" />
        <p className="cert-kicker">Trench Boot Camp</p>
        <h1>Certified Degen</h1>
        <p className="cert-line">This certifies that</p>
        <p className="cert-name">{name}</p>
        <p className="cert-line">cleared all {lessons.length} lessons and quizzes across {new Intl.ListFormat('en', { type: 'conjunction' }).format(WORLDS.map((w) => w.name))}.</p>
        <p className="cert-foot num">Earned {earned} · Paper money only, not financial advice</p>
      </article>
      <div className="cert-actions">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>Print or save as PDF</button>
        <Link href="/academy/" className="btn btn-glass">Back to the map</Link>
      </div>
    </div>
  );
}
