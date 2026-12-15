'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CHAINS, asChain, type Chain } from '../lib/format';

/** The chain a page shows (?c=bsc / robinhood; SOL by default), kept in the URL so links and reloads keep it. */
export function useChain(): Chain {
  return asChain(useSearchParams().get('c'));
}

export default function ChainTabs() {
  const chain = useChain();
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const pick = (c: Chain) => {
    const next = new URLSearchParams(params.toString());
    if (c === 'solana') next.delete('c');
    else next.set('c', c);
    router.replace(`${path}${next.size ? `?${next}` : ''}`, { scroll: false });
  };
  return (
    <div className="chain-tabs" role="tablist" aria-label="Chain">
      {CHAINS.map((c) => (
        <button key={c.id} role="tab" aria-selected={c.id === chain} className={c.id === chain ? 'on' : undefined} onClick={() => pick(c.id)}>
          {c.label}
        </button>
      ))}
    </div>
  );
}
