import createMDX from '@next/mdx';
import { fileURLToPath } from 'node:url';

// one .env.local at the repo root serves every app (CLAUDE.md); Next only looks in apps/web by itself
try {
  process.loadEnvFile(fileURLToPath(new URL('../../.env.local', import.meta.url)));
} catch {}

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export', // static files only → Cloudflare Pages, no server to pay for
  trailingSlash: true,
  pageExtensions: ['ts', 'tsx', 'mdx'],
  images: { unoptimized: true },
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
  env: {
    // public values: the anon key is meant to ship to browsers. Never the service-role key.
    NEXT_PUBLIC_SUPABASE_URL: process.env.SUPABASE_URL ?? '',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? '',
    // PostHog project key (phc_…) is public by design; empty = analytics off
    NEXT_PUBLIC_POSTHOG_KEY: process.env.POSTHOG_KEY ?? '',
    NEXT_PUBLIC_POSTHOG_HOST: process.env.POSTHOG_HOST ?? '',
  },
};

// Turbopack needs plugins named as strings; remark-gfm adds tables
export default createMDX({ options: { remarkPlugins: ['remark-gfm'] } })(nextConfig);
