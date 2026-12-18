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
      <span className="brand-word">Trench</span>
    </Link>
  );
}

export default function Sidebar() {
  const path = usePathname();
  const me = useMe();
  const [streak, setStreak] = useState(0);

  const [mini, setMini] = useState(false);
  useEffect(() => {
    setMini(document.documentElement.dataset.side === 'mini');
    // width changes animate only after the first paint, never on page load
    const id = requestAnimationFrame(() => document.documentElement.classList.add('side-anim'));
    return () => cancelAnimationFrame(id);
  }, []);
  const toggle = () => {
    const next = !mini;
    setMini(next);
    if (next) document.documentElement.dataset.side = 'mini';
    else delete document.documentElement.dataset.side;
    try { localStorage.setItem('trench.side', next ? 'mini' : 'full'); } catch {}
  };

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
            <p className="side-welcome">Survive the trenches.</p>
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
                <Link key={it.label} href={it.href} className="side-link" aria-current={path?.startsWith(it.href) ? 'page' : undefined} title={mini ? it.label : undefined}>
                  <Icon name={it.icon} />
                  <span className="side-label">{it.label}</span>
                </Link>
              ) : (
                <span key={it.label} className="side-link soon" aria-disabled title={mini ? `${it.label} (soon)` : undefined}>
                  <Icon name={it.icon} />
                  <span className="side-label">{it.label}</span>
                  <span className="badge">Soon</span>
                </span>
              ),
            )}
          </div>
        ))}
      </nav>

      <button className="side-toggle" onClick={toggle} aria-label={mini ? 'Expand the menu' : 'Collapse the menu to icons'} title={mini ? 'Expand' : 'Collapse'}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
          <rect x="2.5" y="3.5" width="15" height="13" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M7.5 3.5v13" stroke="currentColor" strokeWidth="1.5" />
          <path className="side-toggle-arrow" d="M13 8l-2 2 2 2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="side-label">Collapse</span>
      </button>
    </aside>
  );
}
