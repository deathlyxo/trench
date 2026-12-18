'use client';
import { useEffect, useState } from 'react';
import { thumb, tokenImage } from '../../../supabase/functions/_shared/images.ts';
import { coinUrl, type Chain } from '../lib/format';
import { supabase } from '../lib/supabase';
import CoinIcon from './CoinIcon';

// A coin's picture on the site: the one the extension sent with its trades (tokens.image_url), else the same lookup
// the extension uses (_shared/images.ts). Remembered in this browser, shown as a small resized copy.
const STORE = 'trench.coinpics';
const pending = new Map<string, Promise<string>>();

function remembered(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

async function resolve(chain: Chain, address: string): Promise<string> {
  const key = `${chain}:${address}`;
  const known = remembered()[key];
  if (known) return known;
  const stored = supabase
    ? (await supabase.from('tokens').select('image_url').eq('chain', chain).eq('address', address).maybeSingle()).data?.image_url
    : null;
  const url = (typeof stored === 'string' && stored) || (await tokenImage(chain, address).catch(() => ''));
  if (url) localStorage.setItem(STORE, JSON.stringify({ ...remembered(), [key]: url }));
  return url;
}

export default function CoinPic({ chain, address, symbol, size = 30, link = false }: { chain: Chain; address: string; symbol: string; size?: number; link?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const key = `${chain}:${address}`;
    let p = pending.get(key);
    if (!p) {
      p = resolve(chain, address);
      pending.set(key, p);
    }
    void p.then((u) => alive && setUrl(u || null));
    return () => {
      alive = false;
    };
  }, [chain, address]);
  const pic = <CoinIcon coin={{ icon: url ? thumb(url) : null, symbol }} size={size} />;
  if (!link) return pic;
  return <a className="coin-pic-link" href={coinUrl(chain, address)} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden>{pic}</a>;
}
