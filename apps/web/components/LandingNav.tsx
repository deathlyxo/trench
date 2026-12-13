'use client';
import Link from 'next/link';
import { useMe } from '../lib/useMe';
import { Brand } from './Sidebar';

export default function LandingNav() {
  const me = useMe();
  return (
    <header className="lnav">
      <Brand />
      <nav aria-label="Main">
        <Link href="/academy/">Boot Camp</Link>
        <Link href="/coins/">Coins</Link>
        <Link href="/leaderboard/">Leaderboard</Link>
      </nav>
      <Link href={me ? '/portfolio/' : '/account/'} className="btn btn-glass btn-sm">
        {me ? (me.handle ? `@${me.handle}` : 'Portfolio') : 'Sign in'}
      </Link>
    </header>
  );
}
