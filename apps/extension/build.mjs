// Builds the unpacked extension into dist/. Load it at chrome://extensions → Developer mode → Load unpacked → dist.
import { context, build } from 'esbuild';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';

const watch = process.argv.includes('--watch');
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
  console.warn('! SUPABASE_URL / SUPABASE_ANON_KEY not set (.env.local): the panel will show prices but cannot sign in or trade.');
}

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/icons', { recursive: true });
for (const size of [16, 32, 48, 128]) copyFileSync(`icons/icon${size}.png`, `dist/icons/icon${size}.png`);
for (const [from, to] of [['manifest.json', 'manifest.json'], ['src/panel.html', 'panel.html'], ['src/theme.css', 'theme.css'], ['src/panel.css', 'panel.css']]) {
  copyFileSync(from, `dist/${to}`);
}

const options = {
  entryPoints: ['src/panel.ts', 'src/background.ts'],
  bundle: true,
  outdir: 'dist',
  format: 'esm',
  target: 'chrome116',
  minify: !watch,
  sourcemap: watch,
  logLevel: 'info',
  define: {
    // public values (the anon key is meant to ship to clients); the service-role key must never be here
    __SUPABASE_URL__: JSON.stringify(process.env.SUPABASE_URL ?? ''),
    __SUPABASE_ANON_KEY__: JSON.stringify(process.env.SUPABASE_ANON_KEY ?? ''),
    __SITE_URL__: JSON.stringify(process.env.SITE_URL || 'http://localhost:3000'),
  },
};

// content scripts can't be ES modules: bundle them as classic scripts
const contentOptions = { ...options, entryPoints: ['src/content.ts', 'src/chart-lines.ts', 'src/link.ts'], format: 'iife' };

if (watch) {
  await (await context(options)).watch();
  await (await context(contentOptions)).watch();
} else {
  await build(options);
  await build(contentOptions);
}
