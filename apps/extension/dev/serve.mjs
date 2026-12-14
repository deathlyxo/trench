// Dev-only: serves dist/ with a fake chrome.* so the panel can be previewed in a normal browser tab.
// Usage: npm run build && npm run preview, then open http://localhost:5179/?url=<a token page URL>
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const stub = await readFile(new URL('./chrome-stub.js', import.meta.url), 'utf8');

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = normalize(join('dist', path === '/' ? 'panel.html' : path));
  if (!file.startsWith('dist')) return res.writeHead(403).end();
  try {
    let body = await readFile(file);
    if (file.endsWith('panel.html')) body = String(body).replace('<script type="module"', `<script>${stub}</script>\n  <script type="module"`);
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(5179, () => console.log('Panel preview on http://localhost:5179/?url=https://axiom.trade/meme/<pair>'));
