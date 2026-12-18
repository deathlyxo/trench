import type { Metadata } from 'next';
import FinalExam from '../../../../components/FinalExam';

export const metadata: Metadata = {
  title: 'Final exam',
  description: 'The Boot Camp final exam: random questions from every lesson, full marks to become a Certified Degen.',
};

export default function Page() {
  return <FinalExam />;
}
