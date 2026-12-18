import type { Metadata } from 'next';
import Certificate from '../../../../components/Certificate';

export const metadata: Metadata = {
  title: 'Certified Degen',
  description: 'The Boot Camp certificate: earned by passing every quiz in all four worlds.',
};

export default function Page() {
  return <Certificate />;
}
