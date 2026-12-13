import Link from 'next/link';
import lessons from '../../../content/academy/lessons.json';
import LiveLaunches from '../components/LiveLaunches';

export default function Home() {
  return (
    <>
      <div className="wrap hero">
        <div>
          <h1>Learn the trenches with fake money.</h1>
          <p className="lede">
            Paper trade real memecoins at real prices, from a panel beside the token pages you already browse. Every
            trade is graded, explained and ranked.
          </p>
          <div className="hero-actions">
            <Link href="/academy/your-first-paper-trade/" className="btn btn-primary">
              Make your first paper trade
            </Link>
            <Link href="/academy/" className="btn btn-ghost">
              Start Boot Camp
            </Link>
          </div>
          <p className="hero-note">Free. No wallet, no deposit. You start with 10 paper SOL.</p>
        </div>
        <LiveLaunches />
      </div>

      <section className="section">
        <div className="wrap">
          <h2>How it works</h2>
          <ol className="steps">
            <li>
              <h3>Open a token</h3>
              <p>Browse GMGN, Pump.fun or DexScreener as usual. The Trench panel picks up the token you're looking at.</p>
            </li>
            <li>
              <h3>Trade it on paper</h3>
              <p>Buy and sell with paper SOL. Fills use the live pool, with real slippage, fees and network delay.</p>
            </li>
            <li>
              <h3>Hear from the coach</h3>
              <p>Before you click, the panel flags what you'd miss: thin liquidity, a coin that already ran, a bet too big.</p>
            </li>
            <li>
              <h3>Climb the board</h3>
              <p>Every trade lands on your HQ portfolio and profile. The leaderboard ranks return, not balance.</p>
            </li>
          </ol>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>Boot Camp: six short lessons before you risk a cent</h2>
          <p className="section-intro">
            Each lesson ends with a mission you complete by paper trading, so the habit sticks before real money is
            involved.
          </p>
          <ol className="lessons">
            {lessons.map((l) => (
              <li key={l.slug}>
                <Link href={`/academy/${l.slug}/`}>
                  <div>
                    <h3>{l.title}</h3>
                    <p>{l.summary}</p>
                  </div>
                  <span className="mins">{l.minutes} min</span>
                </Link>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}
