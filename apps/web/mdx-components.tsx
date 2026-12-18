import { isValidElement } from 'react';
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

/** A paragraph that opens with a bold "Check:" becomes a callout: the thing to look at before you trade. */
function P({ children }: { children?: React.ReactNode }) {
  const first = Array.isArray(children) ? children[0] : children;
  const isCheck = isValidElement<{ children?: React.ReactNode }>(first) && first.type === 'strong' && first.props.children === 'Check:';
  if (!isCheck) return <p>{children}</p>;
  return (
    <div className="callout-check">
      <span className="callout-icon" aria-hidden>✓</span>
      <p>{children}</p>
    </div>
  );
}

const components: MDXComponents = { Mission, p: P };

export function useMDXComponents(): MDXComponents {
  return components;
}
