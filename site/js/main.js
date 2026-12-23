import { markSVG, glyphSVG, launchSealSVG } from './seal.js';
import { commitmentHash, hex } from './engine.js';
import { sfx } from './sound.js';
import { seqPlayer } from './seq.js';

{
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };

// ── marks ──
$$('[data-mark]').forEach((el, i) => (el.innerHTML = markSVG({ seed: 3 + i * 0, size: '100%' }).replace('width="100%" height="100%"', 'width="100%"')));
$$('[data-glyph]').forEach((el) => (el.innerHTML = glyphSVG({ size: 30, ink: '#b3121f', band: '#0b0608' })));

// ── gate ──
const gate = $('#gate');
if (store.get('bb-gate') !== 'ok') {
  gate.hidden = false;
  document.documentElement.classList.add('gate-open');
  const closeGate = () => { gate.hidden = true; document.documentElement.classList.remove('gate-open'); };
  const boxes = ['#g-age', '#g-region', '#g-risk'].map((s) => $(s));
  const sync = () => ($('#g-go').disabled = !boxes.every((b) => b.checked));
  boxes.forEach((b) => b.addEventListener('change', sync));
  $('#g-go').addEventListener('click', () => { store.set('bb-gate', 'ok'); closeGate(); sfx.stamp(); });
  $('#g-no').addEventListener('click', () => {
    $('#g-msg').textContent = "Then the auction room stays locked. You can still read how it works.";
    setTimeout(() => { closeGate(); $('#seal').disabled = true; $('#bidform').dataset.locked = '1'; }, 1800);
  });
  setTimeout(() => $('#g-age').focus(), 50);
}

// ── sound ──
const sb = $('#sound');
sb.addEventListener('click', () => {
  const v = !sfx.on; sfx.set(v);
  sb.setAttribute('aria-pressed', v); sb.setAttribute('aria-label', v ? 'Sound on' : 'Sound off');
  if (v) sfx.stamp();
});

// ── cursor ──
if (fine && !reduced) {
  const c = $('#cursor'); let x = innerWidth / 2, y = innerHeight / 2, cx = x, cy = y, armed = false;
  addEventListener('pointermove', (e) => {
    x = e.clientX; y = e.clientY;
    if (!armed && e.pointerType === 'mouse') { armed = true; cx = x; cy = y; document.documentElement.classList.add('has-cursor'); }
  }, { passive: true });
  // if the pointer leaves the window, give the system cursor back
  document.addEventListener('mouseleave', () => { armed = false; document.documentElement.classList.remove('has-cursor'); });
  addEventListener('pointerdown', () => c.classList.add('down')); addEventListener('pointerup', () => c.classList.remove('down'));
  document.addEventListener('pointerover', (e) => {
    const h = e.target.closest('a,button,input,select,label,summary,canvas#ex,[role=tab]');
    c.classList.toggle('hover', !!h && !e.target.closest('canvas'));
    if (h && h.matches('a,button,[role=tab],summary')) sfx.hover();
  });
  (function follow() { cx += (x - cx) * 0.22; cy += (y - cy) * 0.22; c.style.transform = `translate(${cx}px,${cy}px)`; requestAnimationFrame(follow); })();
  // magnetic buttons
  $$('.btn').forEach((b) => {
    b.addEventListener('pointermove', (e) => { const r = b.getBoundingClientRect(); b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.12}px,${(e.clientY - r.top - r.height / 2) * 0.2}px)`; });
    b.addEventListener('pointerleave', () => (b.style.transform = ''));
  });
}

// ── nav ──
const nav = $('#nav'), menu = $('#menu'), sheet = $('#sheet');
menu.addEventListener('click', () => { const o = menu.getAttribute('aria-expanded') !== 'true'; menu.setAttribute('aria-expanded', o); sheet.hidden = !o; document.body.style.overflow = o ? 'hidden' : ''; });
sheet.addEventListener('click', (e) => { if (e.target.closest('a')) { menu.setAttribute('aria-expanded', false); sheet.hidden = true; document.body.style.overflow = ''; } });
let lastY = scrollY;
addEventListener('scroll', () => {
  const y = scrollY, film = $('#film'), inFilm = y < film.offsetTop + film.offsetHeight - innerHeight;
  nav.classList.toggle('solid', !inFilm);
  nav.classList.toggle('hide', inFilm && y > 200 && y > lastY && sheet.hidden);
  lastY = y;
}, { passive: true });
const secIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) $$('#nav nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id)); }), { rootMargin: '-45% 0px -50% 0px' });
$$('main > section[id]').forEach((s) => secIO.observe(s));

// ── split headlines + rise-ins ──
$$('.split').forEach((el) => {
  let i = 0;
  el.innerHTML = el.textContent.split(' ').map((w) => `<span class="wd">${[...w].map((ch) => `<span class="ch" style="--i:${i++}">${ch}</span>`).join('')}</span>`).join(' ');
});
$$('.card,.steps li,.why > div,.edge dl div,.tier,.road li,.proj-steps li,.vs,.flowcol,.hashlab,.v2,.faq details').forEach((el) => el.classList.add('rise'));
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -12% 0px' });
const observeRise = () => $$('.split,.rise,.alloc').forEach((el) => io.observe(el));

// ═════════════ FILM ═════════════
const CH = [[0, 8], [8, 16], [16, 22], [22, 29], [29, 36]], DUR = 36;
const film = $('#film'), screens = $('.screens', film);
const variant = () => (innerWidth / innerHeight < 0.8 ? 'mobile' : 'desktop');
let vids = [], seq = null, cur = 0, target = 0, built = '', fired = new Set();
// Phones play the film as a frame sequence on a canvas (video seeking is too
// slow there); larger screens scrub real video.
function buildVideos() {
  const v = variant(); if (built === v) return; built = v;
  if (seq) { seq.destroy(); seq = null; }
  screens.innerHTML = ''; vids = [];
  if (v === 'mobile') {
    const cv = document.createElement('canvas'); cv.className = 'seq on';
    screens.appendChild(cv);
    seq = seqPlayer(cv, { base: 'media/seq-m/', count: 540, fps: 15, poster: 'media/poster0-mobile.jpg' });
    seq.set(cur);
    return;
  }
  vids = CH.map((_, i) => {
    const el = document.createElement('video');
    el.muted = true; el.playsInline = true; el.preload = i < 2 ? 'auto' : 'none'; el.setAttribute('muted', ''); el.setAttribute('playsinline', '');
    el.poster = `media/poster${i}-${v}.jpg`;
    el.innerHTML = `<source src="media/ch${i}-${v}.webm" type="video/webm"><source src="media/ch${i}-${v}.mp4" type="video/mp4">`;
    el.addEventListener('error', () => {}, true);
    screens.appendChild(el); return el;
  });
  vids[0].classList.add('on');
}
function filmProgress() {
  const r = film.getBoundingClientRect(), span = film.offsetHeight - innerHeight;
  return Math.min(1, Math.max(0, -r.top / span));
}
const beats = $$('[data-beat]', film).map((el) => [el, ...el.dataset.beat.split(',').map(Number)]);
const counts = $$('.count b', film).map((el) => [el, +el.dataset.n]);
const rails = $$('.rail li', film);
const setClass = (el, k, on) => { if (el.classList.contains(k) !== on) el.classList.toggle(k, on); };
function applyFilm(T) {
  let c = CH.findIndex(([s, e]) => T >= s && T < e); if (c < 0) c = 4;
  if (seq) seq.set(T);
  vids.forEach((v, i) => {
    setClass(v, 'on', i === c);
    if (i === c + 1 && v.preload === 'none') { v.preload = 'auto'; v.load(); }
  });
  const v = vids[c];
  if (v) {
    if (v.preload === 'none') { v.preload = 'auto'; v.load(); }
    const local = Math.min(T - CH[c][0], CH[c][1] - CH[c][0] - 0.04);
    if (v.readyState >= 1 && !v.seeking && Math.abs(v.currentTime - local) > 0.015) { try { v.currentTime = local; } catch {} }
  }
  for (const [el, a, b] of beats) setClass(el, 'in', T >= a && T < b);
  for (const [el, n] of counts) { setClass(el, 'on', T >= n - 0.3 && T < n + 0.45); setClass(el, 'off', T >= n + 0.45); }
  rails.forEach((li, i) => { const [s, e] = CH[i]; const p = Math.min(1, Math.max(0, (T - s) / (e - s))).toFixed(3); if (li.style.getPropertyValue('--p') !== p) li.style.setProperty('--p', p); setClass(li, 'on', i === c); });
  const tc = $('#tc'), tt = `00:${String(Math.floor(T)).padStart(2, '0')}`; if (tc.textContent !== tt) tc.textContent = tt;
  // sound cues when playing forward
  for (const [at, fn] of [[16.5, () => sfx.tick()], [17.3, () => sfx.tick()], [18.1, () => sfx.tick(true)], [18.25, () => sfx.vault()], [10.3, () => sfx.stamp()]]) {
    if (T >= at && !fired.has(at) && T - at < 0.6) { fired.add(at); fn(); }
    if (T < at - 0.5) fired.delete(at);
  }
}
if (!reduced) {
  buildVideos();
  addEventListener('resize', () => { buildVideos(); });
  let last = -1;
  (function tick() {
    target = filmProgress() * DUR;
    cur += (target - cur) * 0.16;
    if (Math.abs(target - cur) < 0.002) cur = target;
    // only touch the page when the playhead actually moved
    if (Math.abs(cur - last) > 0.0005) { applyFilm(cur); last = cur; }
    requestAnimationFrame(tick);
  })();
} else {
  $$('.stills .ph').forEach((el) => (el.style.backgroundImage = `url(media/still${el.dataset.poster}-desktop.jpg)`));
}

// ═════════════ LAUNCHES ═════════════
const LAUNCHES = {
  live: [
    { name: 'Lanternfish', t: '$LANT', d: 'Bioluminescent data for deep-sea research buoys.', stats: [['Sealed bids', 'live in the room'], ['For sale', '1,000,000']], href: '#room', fill: 64 },
    { name: 'Saltmarsh', t: '$SALT', d: 'Community-owned coastal carbon credits.', stats: [['Sealed bids', '1,204'], ['Closes in', '05:12:44']], fill: 81, ends: 5 * 3600 + 12 * 60 + 44 },
    { name: 'Velvet Index', t: '$VLVT', d: 'An index of creator coins, rebalanced weekly.', stats: [['Sealed bids', '388'], ['Closes in', '19:40:02']], fill: 23, ends: 19 * 3600 + 40 * 60 + 2 },
  ],
  soon: [
    { name: 'Moth Radio', t: '$MOTH', d: 'Pirate radio for onchain musicians.', stats: [['Opens', 'Jan 9'], ['Window', '24 hours']] },
    { name: 'Paperboat', t: '$PAPR', d: 'Micro-insurance for small fishing crews.', stats: [['Opens', 'Jan 14'], ['Window', '3 days']] },
    { name: 'Quiet Harbor', t: '$QH', d: 'Private messaging relays, paid per byte.', stats: [['Opens', 'Jan 22'], ['Window', '6 hours']] },
  ],
  past: [
    { name: 'Tidewater', t: '$TIDE', d: 'Cleared at 0.031 SOL. Pool opened at the same price.', stats: [['Oversubscribed', '4.2×'], ['Refunded', '412 SOL']], status: 'CLEARED' },
    { name: 'Ember Loom', t: '$LOOM', d: 'Cleared at 0.0074 SOL across 3,812 bidders.', stats: [['Oversubscribed', '1.8×'], ['Refunded', '96 SOL']], status: 'CLEARED' },
    { name: 'Glasswing', t: '$GLSW', d: 'Missed its minimum raise. Every bid was refunded in full.', stats: [['Raised', '61% of minimum'], ['Refunded', '100%']], status: 'REFUNDED' },
  ],
};
function renderCards(tab) {
  $('#cards').setAttribute('aria-labelledby', 'tab-' + tab);
  $('#cards').innerHTML = LAUNCHES[tab].map((l) => `
    <article class="card rise in">
      <span class="badge ${tab === 'live' ? 'live' : ''}">${tab === 'live' ? 'Live' : tab === 'soon' ? 'Upcoming' : l.status === 'REFUNDED' ? 'Refunded' : 'Cleared'}</span>
      <div class="art">${launchSealSVG(l.name, l.t, { size: '100%', status: l.status || '' }).replace('width="100%" height="100%"', 'width="100%"')}</div>
      <div><h3>${l.name}</h3><span class="tk">${l.t}</span></div>
      <p>${l.d}</p>
      ${l.fill != null ? `<div class="bar" aria-label="Bid window ${l.fill}% elapsed"><i style="width:${l.fill}%"></i></div>` : ''}
      <dl>${l.stats.map(([a, b]) => `<div><dt>${a}</dt><dd ${l.ends && a === 'Closes in' ? `data-ends="${l.ends}"` : ''}>${b}</dd></div>`).join('')}</dl>
      ${l.href ? `<a class="btn small" href="${l.href}">Bid in the room</a>` : ''}
    </article>`).join('');
}
$$('.tabs [role=tab]').forEach((b) => b.addEventListener('click', () => {
  $$('.tabs [role=tab]').forEach((x) => x.setAttribute('aria-selected', x === b)); renderCards(b.dataset.tab);
}));
$('.tabs').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const tabs = $$('.tabs [role=tab]'), i = tabs.indexOf(document.activeElement), n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
  n.focus(); n.click();
});
renderCards('live');
const t0 = Date.now();
setInterval(() => $$('[data-ends]').forEach((el) => { const s = Math.max(0, +el.dataset.ends - Math.floor((Date.now() - t0) / 1000)); el.textContent = [s / 3600, (s % 3600) / 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, '0')).join(':'); }), 1000);

// ═════════════ HASH LAB ═════════════
const LID = new Uint8Array(32).fill(0x4c), BID = new Uint8Array(32).fill(0x59);
const newSalt = () => { const s = new Uint8Array(32); crypto.getRandomValues(s); return hex(s); };
$('#hl-salt').value = newSalt();
let prevHash = '';
function hashLab() {
  const p = parseFloat($('#hl-price').value), a = $('#hl-amt').value.replace(/[^0-9]/g, '');
  const sh = $('#hl-salt').value.trim().toLowerCase();
  const out = $('#hl-hash');
  if (!(p >= 0) || !a || !/^[0-9a-f]{64}$/.test(sh)) { out.textContent = 'Enter a price, an amount and a 64-character hex salt.'; return; }
  const salt = new Uint8Array(sh.match(/../g).map((x) => parseInt(x, 16)));
  const h = hex(commitmentHash(LID, BID, BigInt(Math.round(p * 1e6)), BigInt(a), salt));
  out.innerHTML = [...h].map((c, i) => (prevHash && prevHash[i] !== c ? `<span class="chg">${c}</span>` : c)).join('');
  prevHash = h;
  setTimeout(() => $$('.chg', out).forEach((s) => s.classList.remove('chg')), 60);
}
['#hl-price', '#hl-amt', '#hl-salt'].forEach((s) => $(s).addEventListener('input', hashLab));
$('#hl-new').addEventListener('click', () => { $('#hl-salt').value = newSalt(); hashLab(); });
hashLab();

// ═════════════ TOKEN ═════════════
const ALLOC = [
  ['Public sale, through a BLINDBID auction', 'no lockup', 30], ['Ecosystem and treasury', 'released over 4 years', 20],
  ['Staking rewards', 'emitted over 6 years', 15], ['Team', '1-year cliff, then 3 years', 15],
  ['Early backers', '1-year cliff, then 2 years', 10], ['Liquidity', 'paired at the auction price', 10],
];
$('#alloc').innerHTML = ALLOC.map(([a, s, v]) => `<li><span>${a}<small>${s}</small></span><span class="b"><i style="--v:${v * 3.2}"></i></span><em>${v}%</em></li>`).join('');
const TIERS = [
  ['Seal', '10,000 $BLIND', ['A share of protocol fees', 'A share of every forfeit']],
  ['Signet', '50,000 $BLIND', ['Everything in Seal', 'Guaranteed allocation, proportional to stake', 'Early access to new listings']],
  ['Crown', '250,000 $BLIND', ['Everything in Signet', 'Half-price listing fees for your projects', 'A vote on listing standards']],
];
$('#tiers').innerHTML = TIERS.map(([n, need, perks], i) => `<div class="tier"><div class="ts">${markSVG({ seed: 11 + i * 5, size: '100%' }).replace('width="100%" height="100%"', 'width="100%"')}</div><h4>${n}</h4><span class="need">${need}</span><ul>${perks.map((p) => `<li>${p}</li>`).join('')}</ul></div>`).join('');

// ═════════════ PROJECTS ═════════════
function lfPreview(stamp) {
  const name = $('#lf-name').value || 'Your project', tk = ($('#lf-tick').value || '$NEW').toUpperCase();
  const seal = $('#lf-seal');
  seal.innerHTML = launchSealSVG(name, tk.startsWith('$') ? tk : '$' + tk, { size: '100%', status: 'SEALED' }).replace('width="100%" height="100%"', 'width="100%"');
  if (stamp) { seal.classList.remove('stamp'); void seal.offsetWidth; seal.classList.add('stamp'); }
  const supply = +$('#lf-supply').value.replace(/[^0-9]/g, '') || 0, min = parseFloat($('#lf-min').value) || 0, cap = parseFloat($('#lf-cap').value) || 0, lp = +$('#lf-lp').value;
  const maxAtMin = supply * min;
  const rows = [
    ['Raise at the minimum price', maxAtMin.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' SOL'],
    ['Minimum raise', cap.toLocaleString('en-US') + ' SOL'],
    ['Listing fee', '5 SOL'], ['Success fee', '2% of the raise'],
    ['Seeds the pool', lp + '% of the raise'], ['Bid window', $('#lf-win').selectedOptions[0].text],
  ];
  $('#lf-sum').innerHTML = rows.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
  $('#lf-lp-o').textContent = lp + '%';
  $('#lf-lp').style.setProperty('--fill', ((lp - 10) / 40) * 100 + '%');
  return { maxAtMin, cap };
}
['#lf-name', '#lf-tick', '#lf-supply', '#lf-min', '#lf-cap', '#lf-win', '#lf-lp'].forEach((s) => $(s).addEventListener('input', () => lfPreview(false)));
$('#listform').addEventListener('submit', (e) => {
  e.preventDefault();
  const { maxAtMin, cap } = lfPreview(true); sfx.stamp();
  $('#lf-msg').textContent = cap > maxAtMin
    ? 'Heads up: even selling everything at your minimum price wouldn’t reach your minimum raise, so this launch would need bids well above the minimum to succeed.'
    : 'Demo only: nothing was sent. In the live app this step opens your wallet to lock the tokens in the program.';
});
lfPreview(false);

// ═════════════ ROADMAP + FAQ ═════════════
const ROAD = [
  ['Now', 'Demo', 'This film, the live room, the clearing engine and the program, all tested.', true],
  ['Q1 2027 · target', 'Devnet', 'Program on devnet, wallet support, public test launches.'],
  ['Q2 2027 · target', 'Audits, then mainnet beta', 'Two independent audits. Capped launches while it earns trust.'],
  ['Q3 2027 · target', '$BLIND and staking', 'Sold through a BLINDBID auction. Guaranteed allocations. Pools opened on a DEX automatically.'],
  ['Q4 2027 · target', 'Zero-knowledge bids', 'Encrypted bids, validity proofs, threshold decryption. No reveal step.'],
  ['2028 · target', 'Shielded deposits', 'Deposit sizes hidden too, Zcash-style, alongside THE FOG.'],
];
$('#road').innerHTML = ROAD.map(([w, h, p, now], i) => `<li class="${now ? 'now' : ''}"><div class="dot">${markSVG({ seed: 20 + i * 3, size: '100%' }).replace('width="100%" height="100%"', 'width="100%"')}</div><span class="when">${w}</span><h3>${h}</h3><p>${p}</p></li>`).join('');
const FAQ = [
  ['What is a launchpad?', 'A place where a new crypto token is sold to the public for the first time. Usually the first buyers in line get the lowest price, and the first buyers are almost always bots.'],
  ['Why can’t bots see my bid?', 'You don’t send your bid. You send a fingerprint of it (a hash) plus a deposit. The fingerprint reveals nothing about the price or amount. You show the real bid only after bidding has closed, when nobody can react to it.'],
  ['If I bid high, do I pay high?', 'No. You pay the clearing price, the same as every other winner, even if you bid much more. Bidding high just makes sure you’re among the winners. Anything you bid above the price comes back to you.'],
  ['What if my bid is below the price?', 'You get nothing, and your whole deposit comes back.'],
  ['Why a deposit, and why fixed sizes?', 'The deposit proves you can pay. If you could deposit any amount, the deposit would give away your bid. With a handful of fixed sizes, it only says “somewhere under this much.”'],
  ['What if I forget to reveal?', 'You lose 10% of your deposit and get the other 90% back. That stops people from placing fake bids and only revealing the useful ones. The app reminds you, and can reveal for you automatically if you allow it.'],
  ['Can the project, or BLINDBID, change the price?', 'No. The program computes the price from the revealed bids with fixed rules that anyone can check. The project can’t touch the money until every bid is settled.'],
  ['How does the trading pool start?', 'A share of the raise (the project picks 10–50%) plus tokens set aside at listing are paired at the clearing price. So trading opens where the auction ended, not at a bot-chosen price.'],
  ['Is this live with real money?', 'No. This is a demo with a simulated wallet. The program passes its tests but has not been audited or deployed to mainnet.'],
];
$('#faqlist').innerHTML = FAQ.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('');
observeRise();

// ═════════════ lazy modules ═════════════
const lazy = (sel, load) => { const el = $(sel); const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { o.disconnect(); load(); } }, { rootMargin: '600px' }); o.observe(el); };
lazy('#room', () => import('./room.js').then((m) => m.initRoom({ sfx, reduced })));
lazy('#price', () => import('./explainer.js').then((m) => m.initExplainer({ sfx })));
lazy('#bots', () => import('./versus.js').then((m) => m.initVersus({ reduced })));
}
