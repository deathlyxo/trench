import { expect, it } from 'vitest';
import { scrub } from '../components/Analytics';

it('strips sign-in tokens from URLs before they reach PostHog', () => {
  expect(scrub('https://t.app/account/#access_token=abc&refresh_token=def')).toBe('https://t.app/account/');
  expect(scrub('https://t.app/account/?code=xyz&h=dora')).toBe('https://t.app/account/?h=dora');
  expect(scrub('/u/?h=dora&token_hash=1')).toBe('/u/?h=dora');
});
