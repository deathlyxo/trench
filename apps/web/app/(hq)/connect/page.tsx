import type { Metadata } from 'next';
import Connect from './Connect';

export const metadata: Metadata = { title: 'Connect the extension' };

export default function Page() {
  return (
    <>
      <div className="page-head">
        <h1>Connect the extension</h1>
        <p>Signs the Trench panel in as this account, so your paper trades show on your profile.</p>
      </div>
      <Connect />
    </>
  );
}
