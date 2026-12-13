import type { Metadata } from 'next';
import lessons from '../../../../../content/academy/lessons.json';
import CampPath from '../../../components/CampPath';

export const metadata: Metadata = {
  title: 'Boot Camp',
  description: 'Boot Camp: six short lessons on memecoins, rugs, sizing and timing, each ending in a paper-trading mission.',
};

export default function Academy() {
  const total = lessons.reduce((s, l) => s + l.minutes, 0);
  return (
    <>
      <div className="page-head">
        <h1>Boot Camp</h1>
        <p>
          Six lessons, about {total} minutes in all. Take them in order and finish one a day to grow your streak. Each
          ends with a mission you complete by paper trading, and the coach in the panel points back to them when it
          spots a mistake.
        </p>
      </div>
      <CampPath />
    </>
  );
}
