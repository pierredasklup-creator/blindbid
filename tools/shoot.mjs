// Screenshot the site at desktop + phone sizes and report console errors.
// node tools/shoot.mjs <outdir> [desktop|mobile|both] [--gate]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';
const out = process.argv[2] || 'shots'; const which = process.argv[3] || 'both'; const keepGate = process.argv.includes('--gate');
fs.mkdirSync(out, { recursive: true });
const URL = process.env.URL || 'http://localhost:8765/site/index.html';
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
async function run(name, ctxOpts) {
  const ctx = await b.newContext(ctxOpts);
  if (!keepGate) await ctx.addInitScript(() => { try { localStorage.setItem('bb-gate', 'ok'); } catch {} });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await p.goto(URL, { waitUntil: 'load' });
  await p.waitForTimeout(1500);
  if (keepGate) await p.screenshot({ path: `${out}/${name}-gate.png` });
  const filmH = await p.evaluate(() => document.getElementById('film').offsetHeight - innerHeight);
  for (const T of [0, 3, 7, 11, 17.3, 19, 26, 34.5]) {
    await p.evaluate((y) => window.scrollTo(0, y), Math.round((T / 36) * filmH));
    await p.waitForTimeout(1600);
    await p.screenshot({ path: `${out}/${name}-film-${String(T).padStart(4, '0')}.png` });
  }
  for (const id of ['room', 'launches', 'price', 'bots', 'security', 'token', 'projects', 'roadmap', 'trailer', 'faq', 'risk']) {
    const h = await p.evaluate((id) => { const el = document.getElementById(id); el.scrollIntoView(); return el.offsetHeight; }, id);
    for (let y = 0; y < h; y += 400) { await p.evaluate(([id, y]) => scrollTo(0, document.getElementById(id).offsetTop + y), [id, y]); await p.waitForTimeout(120); }
    await p.evaluate((id) => document.getElementById(id).scrollIntoView(), id);
    await p.waitForTimeout(id === 'room' ? 6000 : 1200);
    await p.locator('#' + id).screenshot({ path: `${out}/${name}-${id}.png` });
  }
  const sw = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  console.log(name, 'scrollWidth', sw, 'errors:', errs.length ? errs : 'none');
  await ctx.close();
}
if (which !== 'mobile') await run('desk', { viewport: { width: 1440, height: 900 } });
if (which !== 'desktop') await run('phone', { ...devices['iPhone 13'] });
await b.close();
