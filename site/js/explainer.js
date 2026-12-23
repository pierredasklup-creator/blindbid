// "Drag the bids. Watch the price." — an interactive uniform-price auction,
// computed live by the same engine the on-chain program mirrors.
import { clear, fillFor, MAX_TICKS } from './engine.js';

const MIN = 20, TICK = 2; // prices in thousandths of SOL: 0.020 + 0.002·t
const NAMES = ['Ada', 'Bo', 'Cy', 'Dee', 'Eli', 'Fen', 'Gus', 'Hal', 'Ivy', 'Jo', 'Kit', 'Lu', 'Mo', 'Nia'];

export function initExplainer({ sfx }) {
  const cv = document.getElementById('ex'), g = cv.getContext('2d');
  const sup = document.getElementById('ex-supply');
  let bids = [], drag = null, hover = -1, W = 0, H = 0, dpr = 1, raf = 0, note = '';
  const rnd = (() => { let s = 7; return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296); })();

  function shuffle() {
    bids = NAMES.slice(0, 12).map((name, i) => ({ id: i, name, tick: Math.floor(Math.pow(rnd(), 1.3) * 34), amount: 4 + Math.floor(rnd() * 18), x: 0, w: 0, y: 0 }));
    bids[0].amount = 30; bids[0].tick = 31; bids[0].name = 'Whale';
    note = 'The whale bid 0.082. Look at what they actually pay.';
    layout(true); draw();
  }
  function sybil() {
    const whale = bids.reduce((a, b) => (b.amount > a.amount ? b : a));
    if (whale.amount < 10) { note = 'No big bid left to split. Shuffle first.'; return draw(); }
    const before = compute(), fBefore = fillOf(before, whale);
    const parts = 5, each = whale.amount / parts;
    bids = bids.filter((b) => b !== whale);
    for (let k = 0; k < parts; k++) bids.push({ id: 100 + k + bids.length, name: whale.name + ' #' + (k + 1), tick: whale.tick, amount: each, x: whale.x, w: 0, y: 0, split: true });
    const after = compute(), fAfter = bids.filter((b) => b.split).reduce((s, b) => s + fillOf(after, b), 0);
    note = `Split into ${parts} wallets: price ${fmt(before)} → ${fmt(after)}, tokens ${fBefore.toFixed(1)}k → ${fAfter.toFixed(1)}k. Splitting gains nothing.`;
    layout(false); draw();
  }
  const fmt = (r) => (r.outcome === 'cleared' ? (Number(r.clearingPrice) / 1000).toFixed(3) : '–');
  // amounts can be fractional after a split: work in units of 1/1000 k-tokens
  function compute() {
    const d = Array(MAX_TICKS).fill(0n);
    for (const b of bids) d[b.tick] += BigInt(Math.round(b.amount * 1000));
    return clear(d, BigInt(+sup.value * 1000), BigInt(MIN), BigInt(TICK), 0);
  }
  const fillOf = (r, b) => Number(fillFor(r, b.tick, BigInt(Math.round(b.amount * 1000)))) / 1000;

  const pad = { l: 54, r: 18, t: 26, b: 38 };
  function layout(snap) {
    const sorted = [...bids].sort((a, b) => b.tick - a.tick || b.amount - a.amount);
    const total = Math.max(bids.reduce((s, b) => s + b.amount, 0), +sup.value * 1.08);
    const w = W - pad.l - pad.r;
    let x = 0;
    for (const b of sorted) { b.tx = pad.l + (x / total) * w; b.tw = (b.amount / total) * w; x += b.amount; if (snap) { b.x = b.tx; b.w = b.tw; } }
    return total;
  }
  const yOf = (tick) => pad.t + (H - pad.t - pad.b) * (1 - (MIN + tick * TICK) / (MIN + 40 * TICK));
  const tickOf = (y) => Math.max(0, Math.min(40, Math.round(((1 - (y - pad.t) / (H - pad.t - pad.b)) * (MIN + 40 * TICK) - MIN) / TICK)));

  function draw() {
    cancelAnimationFrame(raf);
    const total = layout(false);
    const r = compute();
    document.getElementById('ex-price').textContent = fmt(r);
    document.getElementById('ex-supply-o').textContent = sup.value + 'k';
    sup.style.setProperty('--fill', ((sup.value - sup.min) / (sup.max - sup.min)) * 100 + '%');
    document.getElementById('ex-note').textContent = note;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    // grid
    g.font = '12px "JetBrains Mono", monospace'; g.textBaseline = 'middle';
    for (let t = 0; t <= 40; t += 10) { const y = yOf(t); g.strokeStyle = 'rgba(239,230,216,.08)'; g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W - pad.r, y); g.stroke(); g.fillStyle = '#7d6f63'; g.fillText(((MIN + t * TICK) / 1000).toFixed(3), 4, y); }
    let moving = false;
    for (const b of bids) {
      b.x += (b.tx - b.x) * 0.22; b.w += (b.tw - b.w) * 0.22; if (Math.abs(b.tx - b.x) > 0.3) moving = true;
      const y = yOf(b.tick), st = r.outcome !== 'cleared' ? 'lose' : b.tick > r.clearingTick ? 'win' : b.tick === r.clearingTick ? 'mar' : 'lose';
      const base = H - pad.b;
      g.fillStyle = st === 'win' ? '#d9b26f' : st === 'mar' ? '#9c7a3e' : '#3a2c2f';
      if (b === drag?.b || bids.indexOf(b) === hover) g.fillStyle = st === 'lose' ? '#5a4448' : '#f4dca2';
      g.fillRect(b.x + 1, y, Math.max(1, b.w - 2), base - y);
      if (st === 'mar') { // hatch the share that is not filled
        const f = fillOf(r, b) / b.amount;
        g.save(); g.beginPath(); g.rect(b.x + 1, y, b.w - 2, base - y); g.clip();
        g.strokeStyle = 'rgba(11,6,8,.55)'; g.lineWidth = 3;
        const top = y + (base - y) * 0; for (let k = -H; k < b.w + H; k += 8) { g.beginPath(); g.moveTo(b.x + k, base); g.lineTo(b.x + k + (base - top), top); g.stroke(); }
        g.restore();
        g.fillStyle = '#f4dca2'; g.font = '11px "Hanken Grotesk"'; if (b.w > 34) g.fillText(Math.round(f * 100) + '%', b.x + 4, y + 12);
      }
      // grab handle
      g.fillStyle = st === 'lose' ? '#6b5a5d' : '#fff1c8'; g.fillRect(b.x + b.w / 2 - 8, y - 3, 16, 3);
      if (b.w > 30) { g.fillStyle = st === 'lose' ? '#8a7b74' : '#1a0f08'; g.font = '600 11px "Hanken Grotesk"'; g.save(); g.translate(b.x + b.w / 2, base - 8); g.rotate(-Math.PI / 2); g.textAlign = 'left'; g.fillText(b.name, 0, 0); g.restore(); }
    }
    // supply line
    const sx = pad.l + (+sup.value / total) * (W - pad.l - pad.r);
    g.strokeStyle = '#d9b26f'; g.setLineDash([5, 5]); g.lineWidth = 1.5; g.beginPath(); g.moveTo(sx, pad.t - 8); g.lineTo(sx, H - pad.b); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#d9b26f'; g.font = '12px "Hanken Grotesk"'; g.textAlign = sx > W - 140 ? 'right' : 'left'; g.fillText('tokens for sale', sx + (sx > W - 140 ? -6 : 6), pad.t - 6); g.textAlign = 'left';
    // clearing line
    if (r.outcome === 'cleared') {
      const cy = yOf(r.clearingTick);
      g.strokeStyle = '#e8433a'; g.lineWidth = 3; g.shadowColor = '#e8433a'; g.shadowBlur = 14; g.beginPath(); g.moveTo(pad.l, cy); g.lineTo(W - pad.r, cy); g.stroke(); g.shadowBlur = 0;
      g.font = 'italic 800 17px "Bodoni Moda"'; const lbl = 'everyone pays ' + fmt(r), lw = g.measureText(lbl).width + 20, lx = W - pad.r - lw - 4, ly = cy - 34;
      g.fillStyle = 'rgba(11,6,8,.88)'; g.beginPath(); g.roundRect(lx, ly, lw, 26, 13); g.fill(); g.strokeStyle = '#e8433a'; g.lineWidth = 1; g.stroke();
      g.fillStyle = '#ff9a8f'; g.fillText(lbl, lx + 10, ly + 14);
    }
    g.fillStyle = '#7d6f63'; g.font = '12px "Hanken Grotesk"'; g.fillText('Bids from highest to lowest price. Width = tokens asked for.', pad.l, H - 14);
    if (moving) raf = requestAnimationFrame(draw);
  }

  function size() {
    dpr = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr; layout(true); draw();
  }
  function pick(e) {
    const rect = cv.getBoundingClientRect(), x = e.clientX - rect.left;
    return bids.findIndex((b) => x >= b.x && x <= b.x + b.w);
  }
  cv.addEventListener('pointerdown', (e) => {
    const i = pick(e); if (i < 0) return;
    drag = { b: bids[i] }; cv.setPointerCapture(e.pointerId); sfx.hover();
    document.getElementById('cursor')?.classList.add('drag');
  });
  cv.addEventListener('pointermove', (e) => {
    const rect = cv.getBoundingClientRect();
    if (drag) {
      const t = tickOf(e.clientY - rect.top);
      if (t !== drag.b.tick) {
        drag.b.tick = t;
        const r = compute();
        const f = fillOf(r, drag.b);
        note = `${drag.b.name} now bids ${((MIN + t * TICK) / 1000).toFixed(3)}. ${f > 0 ? `Wins ${f.toFixed(1)}k tokens and pays ${fmt(r)}, not their bid.` : 'Below the price line: full refund.'}`;
        draw();
      }
    } else { const h = pick(e); if (h !== hover) { hover = h; draw(); } }
  });
  const up = () => { drag = null; document.getElementById('cursor')?.classList.remove('drag'); draw(); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { hover = -1; if (!drag) draw(); });
  sup.addEventListener('input', () => { note = `With ${sup.value}k tokens for sale the price ${+sup.value > 100 ? 'falls: more tokens, fewer bids needed.' : 'rises: fewer tokens go to the highest bids.'}`; draw(); });
  document.getElementById('ex-random').addEventListener('click', shuffle);
  document.getElementById('ex-sybil').addEventListener('click', sybil);
  new ResizeObserver(size).observe(cv);
  shuffle(); size();
}
