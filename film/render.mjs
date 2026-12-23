// Render the film frame by frame in headless Chromium.
// node film/render.mjs --w 1280 --h 720 --out frames/desktop [--from 0 --to 1080 --step 1] [--times 1,3.5,...]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';
import path from 'node:path';
const a = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, arr) => (v.startsWith('--') ? acc.concat([[v.slice(2), arr[i + 1]]]) : acc), []));
const W = +a.w || 1280, H = +a.h || 720, out = a.out || 'frames/test', port = a.port || 8765;
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[page]', m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`http://localhost:${port}/film/film.html?w=${W}&h=${H}`);
await page.waitForFunction(() => window.FILM && window.FILM.ready, null, { timeout: 120000 });
const frames = a.times ? a.times.split(',').map((t) => Math.round(+t * 30)) : (() => { const f = []; for (let i = +(a.from || 0); i < +(a.to || 1080); i += +(a.step || 1)) f.push(i); return f; })();
const t0 = Date.now();
for (const [n, i] of frames.entries()) {
  const data = await page.evaluate(async (i) => { await window.FILM.frame(i); return window.FILM.grab(0.93); }, i);
  fs.writeFileSync(path.join(out, (a.times ? 't' + (i / 30).toFixed(2) : String(i).padStart(5, '0')) + '.jpg'), Buffer.from(data.split(',')[1], 'base64'));
  if (n % 30 === 0) console.log(`frame ${i} (${n + 1}/${frames.length}) ${((Date.now() - t0) / (n + 1)).toFixed(0)}ms/frame`);
}
console.log('done', frames.length, 'frames in', ((Date.now() - t0) / 1000).toFixed(1), 's');
await browser.close();
