import Link from 'next/link';
import HqLayout from './(hq)/layout';

export default function NotFound() {
  return (
    <HqLayout>
      <div className="lesson-locked" style={{ marginTop: '12vh' }}>
        <span className="lesson-locked-icon" aria-hidden>?</span>
        <b>This page got rugged</b>
        <p>Nothing lives at this address. It may have moved, or the link has a typo.</p>
        <Link className="btn btn-primary" href="/academy/">Go to Boot Camp</Link>
      </div>
    </HqLayout>
  );
}
