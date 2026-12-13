import type { MDXComponents } from 'mdx/types';

/** Ends a lesson: a task completed with paper trades. Paper edge, because it's done with fake money. */
function Mission({ children }: { children: React.ReactNode }) {
  return (
    <aside className="mission paper" aria-label="Mission">
      <span className="paper-tag">PAPER</span>
      <h2>Your mission</h2>
      <div>{children}</div>
    </aside>
  );
}

const components: MDXComponents = { Mission };

export function useMDXComponents(): MDXComponents {
  return components;
}
