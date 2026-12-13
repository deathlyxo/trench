import type { Metadata } from 'next';
import Coins from './Coins';

export const metadata: Metadata = {
  title: 'Coins',
  description: 'Live Solana memecoins from DexScreener, with the warning signs a beginner should check first.',
};

export default function Page() {
  return (
    <>
      <div className="page-head">
        <h1>Coins</h1>
        <p>
          Live Solana memecoins with the checks a beginner should make first. Open one on GMGN and trade it on paper
          with the Trench panel.
        </p>
      </div>
      <Coins />
    </>
  );
}
