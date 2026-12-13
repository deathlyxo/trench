import type { ReactNode } from 'react';

/** Duolingo-style feedback card. "fire" for wins and streaks, "rugged" for a miss. */
export default function Celebrate({
  kind,
  title,
  children,
  action,
}: {
  kind: 'fire' | 'rugged';
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  // deterministic sparks so server and client render the same
  const sparks = Array.from({ length: 18 }, (_, i) => ({
    left: `${(i * 37) % 100}%`,
    delay: `${((i * 0.43) % 3).toFixed(2)}s`,
    dur: `${(2.2 + ((i * 0.7) % 1.8)).toFixed(2)}s`,
    size: `${2 + (i % 3)}px`,
  }));

  return (
    <div className={`celebrate ${kind}`} role="status">
      <div className="celebrate-glow" aria-hidden />
      {kind === 'fire' && (
        <>
          <Flame className="flame flame-l" />
          <Flame className="flame flame-r" />
        </>
      )}
      {kind === 'rugged' && <span className="rug-candle" aria-hidden />}
      <div className="sparks" aria-hidden>
        {sparks.map((s, i) => (
          <i key={i} style={{ left: s.left, animationDelay: s.delay, animationDuration: s.dur, width: s.size, height: s.size }} />
        ))}
      </div>
      <div className="celebrate-body">
        <p className="celebrate-title">{title}</p>
        {children && <div className="celebrate-text">{children}</div>}
        {action && <div className="celebrate-action">{action}</div>}
      </div>
    </div>
  );
}

function Flame({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 64 96" aria-hidden>
      <path d="M32 94C14 94 3 82 3 66c0-15 10-23 15-35 2 8 6 12 11 13-3-15 3-30 17-42-2 17 15 27 15 50C61 79 49 94 32 94Z" fill="url(#fl-a)" />
      <path d="M32 94c-9 0-15-6-15-14 0-8 6-12 9-18 1 5 4 7 7 7-1-7 2-13 7-17 0 10 8 15 8 25 0 10-7 17-16 17Z" fill="url(#fl-b)" />
      <defs>
        <linearGradient id="fl-a" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#ff8a1f" />
          <stop offset="1" stopColor="#ff2d1f" />
        </linearGradient>
        <linearGradient id="fl-b" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#ffe08a" />
          <stop offset="1" stopColor="#ff9a2b" />
        </linearGradient>
      </defs>
    </svg>
  );
}
