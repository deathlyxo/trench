'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { readStreak } from '../lib/streak';
import { useMe } from '../lib/useMe';
import Icon, { type IconName } from './Icon';

type Item = { href?: string; label: string; icon: IconName; soon?: boolean };

const GROUPS: { title: string; items: Item[] }[] = [
  { title: 'Learn', items: [
    { href: '/academy/', label: 'Boot Camp', icon: 'camp' },
    { label: 'Red flag drills', icon: 'flag', soon: true },
  ] },
  { title: 'Market', items: [
    { href: '/coins/', label: 'Coins', icon: 'coins' },
    { label: 'KOL tracker', icon: 'eye', soon: true },
  ] },
  { title: 'Compete', items: [
    { href: '/leaderboard/', label: 'Leaderboard', icon: 'trophy' },
    { label: 'Friends feed', icon: 'feed', soon: true },
  ] },
  { title: 'You', items: [
    { href: '/portfolio/', label: 'Portfolio', icon: 'wallet' },
    { href: '/account/', label: 'Account', icon: 'gear' },
  ] },
];

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="Trench home">
      <span className="brand-candle" aria-hidden />
      <span>Trench</span>
    </Link>
  );
}

export default function Sidebar() {
  const path = usePathname();
  const me = useMe();
  const [streak, setStreak] = useState(0);

  useEffect(() => {
    const read = () => setStreak(readStreak().count);
    read();
    window.addEventListener('trench-streak', read);
    return () => window.removeEventListener('trench-streak', read);
  }, []);

  return (
    <aside className="side">
      <div className="side-top">
        <Brand />
        <span className="side-sub">Paper trading academy</span>
      </div>

      <div className="side-hello">
        {me === undefined ? (
          <p className="muted">Loading…</p>
        ) : me ? (
          <>
            <p className="side-welcome">
              Welcome back,
              <br />
              <Link href={me.handle ? `/u/?h=${me.handle}` : '/account/'}>{me.handle ? `@${me.handle}` : 'trader'}</Link>
            </p>
          </>
        ) : (
          <>
            <p className="side-welcome">Learn the trenches with fake money.</p>
            <Link href="/account/" className="btn btn-primary btn-sm">Sign in free</Link>
          </>
        )}
        <p className={`streak-chip${streak ? ' on' : ''}`} title="Days in a row with a finished lesson">
          <Icon name="flame" size={16} />
          <span className="num">{streak}</span> day streak
        </p>
      </div>

      <nav className="side-nav" aria-label="Main">
        {GROUPS.map((g) => (
          <div key={g.title} className="side-group">
            <p className="side-title">{g.title}</p>
            {g.items.map((it) =>
              it.href ? (
                <Link key={it.label} href={it.href} className="side-link" aria-current={path?.startsWith(it.href) ? 'page' : undefined}>
                  <Icon name={it.icon} />
                  {it.label}
                </Link>
              ) : (
                <span key={it.label} className="side-link soon" aria-disabled>
                  <Icon name={it.icon} />
                  {it.label}
                  <span className="badge">Soon</span>
                </span>
              ),
            )}
          </div>
        ))}
      </nav>
    </aside>
  );
}
