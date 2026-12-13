'use client';
import { useEffect, useRef, useState } from 'react';
import Celebrate from './Celebrate';

// A made-up coin for practice. Each fact is either a red flag or not, with the reason.
const FACTS = [
  { text: 'Top 10 wallets hold 61% of the supply', flag: true, why: 'A few wallets can dump on everyone else at once.' },
  { text: 'Pool has $3.8k of liquidity against a $900k market cap', flag: true, why: 'A thin pool means a small sell crashes the price, and you may not get out.' },
  { text: 'Dev wallet sold 80% of its tokens in the first hour', flag: true, why: 'The creator cashing out early is the classic rug pattern.' },
  { text: 'The coin is 3 hours old', flag: false, why: 'New is normal in memecoins. Age alone is not a warning.' },
  { text: 'Mint authority is revoked', flag: false, why: 'Good sign: nobody can print more tokens.' },
  { text: '1,240 holders', flag: false, why: 'Neutral on its own. Check how the supply is spread instead.' },
];

export default function RedFlagDrill() {
  const [picked, setPicked] = useState<number[]>([]);
  const [checked, setChecked] = useState(false);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (checked) result.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [checked]);

  const toggle = (i: number) => !checked && setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
  const right = FACTS.every((f, i) => f.flag === picked.includes(i));
  const missed = FACTS.filter((f, i) => f.flag && !picked.includes(i)).length;
  const wrong = FACTS.filter((f, i) => !f.flag && picked.includes(i)).length;
  const reset = () => (setPicked([]), setChecked(false));

  return (
    <div className="drill">
      <div className="drill-coin glass">
        <div className="drill-head">
          <span className="coin-icon" style={{ width: 52, height: 52 }} aria-hidden>M</span>
          <div>
            <b>$MOONDOG</b>
            <span className="muted">Practice example, not a real coin</span>
          </div>
        </div>
        <p className="drill-q">Tap every red flag, then check your answer.</p>
        <ul className="drill-facts">
          {FACTS.map((f, i) => {
            const on = picked.includes(i);
            const verdict = checked ? (f.flag ? 'is-flag' : 'is-fine') : '';
            return (
              <li key={f.text}>
                <button type="button" className={`fact ${on ? 'on' : ''} ${verdict}`} aria-pressed={on} onClick={() => toggle(i)}>
                  <span className="fact-box" aria-hidden />
                  <span>
                    {f.text}
                    {checked && <span className="fact-why">{f.why}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {!checked && (
          <button type="button" className="btn btn-primary" disabled={!picked.length} onClick={() => setChecked(true)}>
            Check my answer
          </button>
        )}
      </div>

      <div ref={result}>
      {checked &&
        (right ? (
          <Celebrate kind="fire" title="Sharp eyes!" action={<button type="button" className="btn btn-glass" onClick={reset}>Try again</button>}>
            You caught all three red flags and didn't panic over the normal stuff.
          </Celebrate>
        ) : (
          <Celebrate kind="rugged" title="You got rugged" action={<button type="button" className="btn btn-glass" onClick={reset}>Try again</button>}>
            {missed > 0 && `You missed ${missed} red flag${missed > 1 ? 's' : ''}. `}
            {wrong > 0 && `${wrong} of your picks ${wrong > 1 ? 'are' : 'is'} fine on ${wrong > 1 ? 'their' : 'its'} own. `}
            Read why under each fact.
          </Celebrate>
        ))}
      </div>
    </div>
  );
}
