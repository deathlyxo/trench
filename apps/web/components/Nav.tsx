'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

const LINKS = [
  ['/academy/', 'Academy'],
  ['/leaderboard/', 'Leaderboard'],
  ['/portfolio/', 'Portfolio'],
] as const;

export default function Nav() {
  const path = usePathname();
  const [handle, setHandle] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    const load = async () => {
      const { data } = await supabase!.auth.getUser();
      setSignedIn(Boolean(data.user));
      if (!data.user) return setHandle(null);
      const { data: p } = await supabase!.from('profiles').select('handle').eq('user_id', data.user.id).maybeSingle();
      setHandle(p?.handle ?? null);
    };
    void load();
    const { data } = supabase.auth.onAuthStateChange(() => void load());
    return () => data.subscription.unsubscribe();
  }, []);

  return (
    <header className="nav">
      <div className="wrap">
        <Link href="/" className="brand" aria-label="Trench home">
          <span className="brand-mark" aria-hidden />
          <span>Trench</span>
        </Link>
        <nav className="nav-links" aria-label="Main">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} aria-current={path?.startsWith(href) ? 'page' : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        <Link href="/account/" className="nav-me">
          {handle ?? (signedIn ? 'Account' : 'Sign in')}
        </Link>
      </div>
    </header>
  );
}
