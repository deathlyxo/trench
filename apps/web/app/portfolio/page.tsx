import type { Metadata } from 'next';
import Portfolio from './Portfolio';

export const metadata: Metadata = { title: 'Portfolio' };

export default function Page() {
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Portfolio</h1>
        <p>Your practice account: paper SOL, open positions valued at live prices, and every trade you've placed.</p>
      </div>
      <Portfolio />
    </div>
  );
}
