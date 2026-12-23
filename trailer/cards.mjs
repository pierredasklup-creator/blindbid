import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const cards = [
  ['c1', { k: 'Solana · any launch day', t: 'Every launch starts the same way.' }],
  ['c2', { t: 'The bots see you coming.', c: 'red' }],
  ['c3', { k: 'BLINDBID', t: 'So we made the bids invisible.', c: 'gold' }],
  ['c4', { t: 'One price. For everyone.', c: 'gold' }],
  ['end', { end: '1' }],
];
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
for (const [n, q] of cards) {
  await p.goto('http://localhost:8765/trailer/card.html?' + new URLSearchParams(q));
  await p.waitForFunction(() => window.ready);
  await p.waitForTimeout(200);
  await p.screenshot({ path: `build/card-${n}.png` });
}
await b.close(); console.log('cards ok');
