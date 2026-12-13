import type { Metadata } from 'next';
import { Bricolage_Grotesque, JetBrains_Mono } from 'next/font/google';
import Nav from '../components/Nav';
import './globals.css';

const sans = Bricolage_Grotesque({ subsets: ['latin'], variable: '--font-sans', axes: ['wdth'] });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' });

export const metadata: Metadata = {
  title: { default: 'Trench: learn memecoin trading with paper money', template: '%s · Trench' },
  description:
    'Paper trade real memecoins with fake money, right beside the token pages you already use. Lessons, a coach, and a leaderboard that rewards skill.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <Nav />
        <main>{children}</main>
        <footer className="foot">
          <div className="wrap">
            <p>
              Trench is a simulator. Every balance, trade and profit here is fake money priced from real market data.
              Paper results don't predict real results, and nothing on this site is financial advice.
            </p>
            <p>You never need to deposit anywhere to use Trench.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
