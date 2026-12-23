// Side by side: a first-come launch vs a BLINDBID launch, as two looping sims.
export function initVersus({ reduced }) {
  const A = document.getElementById('vs-a'), B = document.getElementById('vs-b');
  const ga = A.getContext('2d'), gb = B.getContext('2d');
  const D = 11; // seconds per loop
  let t0 = performance.now(), raf = 0, visible = false, dpr = 1;
  const R = (s) => () => ((s = (Math.imul(s ^ (s >>> 13), 1274126177) + 0x6d2b79f5) >>> 0) / 4294967296);
  const rr = R(99);
  const bots = Array.from({ length: 46 }, (_, i) => ({ at: 0.25 + rr() * 0.9, y: rr(), x: rr(), v: 0.6 + rr(), a: rr() * 6.28 }));
  const people = Array.from({ length: 10 }, () => ({ at: 1.2 + rr() * 3.4, x: rr(), y: rr() }));
  const price = (t) => t < 0.25 ? 0.01 : t < 4.6 ? 0.01 + 0.085 * Math.pow((t - 0.25) / 4.35, 0.55) : Math.max(0.006, 0.095 - 0.085 * Math.min(1, (t - 4.6) / 1.6));
  const CLEAR = 0.052;
  function size(cv) { dpr = Math.min(2, devicePixelRatio || 1); cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr; }
  function frameA(t) {
    const W = A.clientWidth, H = A.clientHeight, g = ga; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const px = (s) => 16 + (s / D) * (W - 32), py = (p) => H - 24 - (p / 0.1) * (H - 50);
    g.strokeStyle = 'rgba(255,220,200,.08)'; for (let k = 1; k < 5; k++) { g.beginPath(); g.moveTo(16, py(k * 0.02)); g.lineTo(W - 16, py(k * 0.02)); g.stroke(); }
    g.lineWidth = 2.5; g.strokeStyle = '#4df3ff'; g.beginPath();
    for (let s = 0; s <= Math.min(t, D); s += 0.05) { const x = px(s), y = py(price(s)); s ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
    // bots buying early
    for (const b of bots) if (t > b.at) { const s = b.at; g.fillStyle = t > 4.6 && t < 6.2 ? 'rgba(77,243,255,.35)' : '#4df3ff'; g.beginPath(); g.arc(px(s) + Math.sin(b.a + t * 3) * 2, py(price(s)) + (b.y - 0.5) * 10, 2.4, 0, 7); g.fill(); }
    // the human arrives late
    if (t > 4.3) { const s = 4.45; g.fillStyle = '#ff8f7f'; g.beginPath(); g.arc(px(s), py(price(s)), 7, 0, 7); g.fill(); g.fillStyle = '#ffd6cc'; g.font = '600 13px "Hanken Grotesk"'; g.fillText('you buy here', px(s) - 30, py(price(s)) - 14); }
    if (t > 4.7) { g.fillStyle = 'rgba(77,243,255,.9)'; g.font = '600 13px "Hanken Grotesk"'; g.fillText('bots sell to you', px(5.6), py(price(5.4)) - 6); }
    document.getElementById('vs-a-bot').textContent = t > 1.2 ? '0.014' : '–';
    document.getElementById('vs-a-you').textContent = t > 4.4 ? '0.094' : '–';
  }
  function frameB(t) {
    const W = B.clientWidth, H = B.clientHeight, g = gb; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const vx = W / 2, vy = H / 2 + 6, vw = Math.min(170, W * 0.42), vh = Math.min(150, H * 0.55);
    const open = Math.max(0, Math.min(1, (t - 6.2) / 0.6));
    // vault
    g.strokeStyle = `rgba(217,178,111,${1 - open * 0.7})`; g.lineWidth = 2; g.strokeRect(vx - vw / 2, vy - vh / 2, vw, vh);
    g.fillStyle = 'rgba(179,18,31,.06)'; g.fillRect(vx - vw / 2, vy - vh / 2, vw, vh);
    // bots circle blind, bouncing off the walls
    for (const [i, b] of bots.entries()) {
      if (t < b.at) continue;
      const a = b.a + (t - b.at) * b.v * (i % 2 ? 1 : -1), rad = vw * 0.62 + 30 + Math.sin(t * 2 + i) * 14 + (open ? open * 90 : 0);
      const x = vx + Math.cos(a) * rad * (W / H > 1.6 ? 1.3 : 1), y = vy + Math.sin(a) * rad * 0.55;
      g.fillStyle = `rgba(110,140,145,${0.7 * (1 - open)})`; g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fill();
    }
    // sealed bids drop in, from bots and people alike
    const all = [...bots.slice(0, 18).map((b) => ({ at: b.at + 0.4, x: b.x, y: b.y, bot: true })), ...people];
    for (const p of all) {
      if (t < p.at) continue;
      const u = Math.min(1, (t - p.at) / 0.5);
      const x = vx - vw / 2 + 14 + p.x * (vw - 28), yT = vy - vh / 2 + 14 + p.y * (vh - 28), y = yT - (1 - u) * 60;
      if (t < 6.2) { g.fillStyle = '#b3121f'; g.beginPath(); g.arc(x, y, 5.5, 0, 7); g.fill(); g.strokeStyle = '#d9b26f'; g.lineWidth = 1; g.stroke(); }
      else {
        // reveal: everyone moves onto one price line
        const lineY = vy - vh / 2 + vh * 0.42, m = Math.min(1, (t - 6.6) / 1);
        const yy = y + (lineY - y) * Math.max(0, m);
        g.fillStyle = p.bot ? '#8fb7bb' : '#f4dca2'; g.beginPath(); g.arc(x, yy, 4.5, 0, 7); g.fill();
      }
    }
    if (t > 6.6) {
      const lineY = vy - vh / 2 + vh * 0.42;
      g.strokeStyle = '#e8433a'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(vx - vw / 2 - 30, lineY); g.lineTo(vx + vw / 2 + 30, lineY); g.stroke();
      g.fillStyle = '#ffb3a8'; g.font = 'italic 800 15px "Bodoni Moda"'; g.textAlign = 'center'; g.fillText('one price: ' + CLEAR.toFixed(3), vx, lineY - 12); g.textAlign = 'left';
    } else if (t > 1) { g.fillStyle = '#d9b26f'; g.font = '600 13px "Hanken Grotesk"'; g.textAlign = 'center'; g.fillText('sealed', vx, vy + vh / 2 + 18); g.textAlign = 'left'; }
    document.getElementById('vs-b-bot').textContent = t > 7 ? CLEAR.toFixed(3) : '?';
    document.getElementById('vs-b-you').textContent = t > 7 ? CLEAR.toFixed(3) : '?';
  }
  function loop() {
    raf = 0; if (!visible) return;
    const t = reduced ? D - 0.5 : ((performance.now() - t0) / 1000) % (D + 1.5);
    frameA(Math.min(t, D)); frameB(Math.min(t, D));
    if (!reduced) raf = requestAnimationFrame(loop);
  }
  const ro = new ResizeObserver(() => { size(A); size(B); if (!raf) loop(); });
  ro.observe(A); ro.observe(B);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) { t0 = performance.now(); if (!raf) loop(); } }, { threshold: 0.2 });
  io.observe(A);
  document.getElementById('vs-replay').addEventListener('click', () => { t0 = performance.now(); if (!raf) loop(); });
}
