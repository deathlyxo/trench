import type { Metadata, Viewport } from 'next';
import { Archivo, JetBrains_Mono } from 'next/font/google';
import Analytics from '../components/Analytics';
import './globals.css';

// One family, two widths: Archivo Expanded for poster headlines, normal width for everything else.
const sans = Archivo({ subsets: ['latin'], variable: '--font-sans', axes: ['wdth'] });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' });

export const viewport: Viewport = { themeColor: '#0b0d10', colorScheme: 'dark' };

export const metadata: Metadata = {
  title: { default: 'Trench: learn memecoin trading with paper money', template: '%s · Trench' },
  description:
    'Paper trade real memecoins with fake money, right beside the token pages you already use. Lessons, a coach, and a leaderboard that rewards skill.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('trench.side')==='mini')document.documentElement.dataset.side='mini'}catch(e){}" }} />
      </head>
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
