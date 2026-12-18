import type { Metadata } from 'next';
import CampMap from '../../../components/CampMap';

export const metadata: Metadata = {
  title: 'Boot Camp',
  description: 'Boot Camp: sixteen lessons across four worlds on memecoins, launches, rugs, sizing and wallets, each ending in a quiz.',
};

export default function Academy() {
  return <CampMap />;
}
