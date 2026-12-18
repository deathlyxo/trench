import Link from 'next/link';
import CampPath from '../../components/CampPath';
import Disclaimer from '../../components/Disclaimer';
import Hero from '../../components/Hero';
import LandingNav from '../../components/LandingNav';
import LiveLaunches from '../../components/LiveLaunches';
import RedFlagDrill from '../../components/RedFlagDrill';

export default function Home() {
  return (
    <div className="landing">
      <LandingNav />
      <Hero />

      <section className="band">
        <div className="band-head">
          <h2>
            <span className="live-dot" aria-hidden /> Just launched on Solana
          </h2>
          <p>
            Live from DexScreener, every 20 seconds, with what half a paper SOL buys right now. Open one on GMGN and
            the Trench panel lets you trade it with fake money. Most new coins go to zero within a day.
          </p>
        </div>
        <LiveLaunches />
      </section>

      <section className="band band-split">
        <div className="band-head">
          <h2>Spot the red flag</h2>
          <p>
            The trenches are full of traps. Drills like this one train your eye before you risk anything, and every
            answer tells you why.
          </p>
        </div>
        <RedFlagDrill />
      </section>

      <section className="band band-split">
        <div className="band-head">
          <h2>Boot Camp</h2>
          <p>
            Sixteen lessons across four worlds, from your first trade to reading wallets. Each ends in a quiz, and
            passing them all makes you a Certified Degen. Here is the first world.
          </p>
          <Link href="/academy/" className="btn btn-glass">Open Boot Camp</Link>
        </div>
        <CampPath />
      </section>

      <section className="band">
        <div className="band-head">
          <h2>How it works</h2>
        </div>
        <ol className="steps">
          <li className="glass">
            <h3>Open any coin</h3>
            <p>Browse GMGN, Pump.fun or DexScreener as usual. The Trench panel picks up the coin you're looking at.</p>
          </li>
          <li className="glass">
            <h3>Trade it on paper</h3>
            <p>Buy and sell with paper SOL at the live price, with real slippage, fees and network delay.</p>
          </li>
          <li className="glass">
            <h3>Hear from the coach</h3>
            <p>Before you click, the panel flags what you'd miss: a thin pool, a coin that already ran, a bet too big.</p>
          </li>
          <li className="glass">
            <h3>Climb the board</h3>
            <p>Every trade lands on your profile. The leaderboard ranks return, not who has the biggest balance.</p>
          </li>
        </ol>
      </section>

      <Disclaimer />
    </div>
  );
}
