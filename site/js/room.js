// The live auction room: a real commit–reveal auction (same engine as the
// on-chain program) with simulated bidders, a simulated wallet, and a 3D vault.
import {
  Auction, commitmentHash, randomSalt, bucketFor, BUCKETS, cost, hex, tickPrice,
} from './engine.js';
import { launchSealSVG } from './seal.js';

const SOL = 1_000_000_000n;
// prices are lamports per token; shown as SOL per 1,000 tokens (0.020 min, 0.002 steps)
const MIN = 20_000n, TICK = 2_000n, SUPPLY = 1_000_000n;
const COMMIT = 45, OPEN = 48, ARRANGE = 51, CLEAR = 54.2, NEXT = 75;
const $ = (id) => document.getElementById(id);
const fmtSol = (l, d = 3) => (Number(l) / 1e9).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtN = (n) => Number(n).toLocaleString('en-US');
const priceOf = (t) => tickPrice(MIN, TICK, t);
const fmtP = (p) => fmtSol(BigInt(p) * 1000n);

export function initRoom({ sfx, reduced }) {
  $('lotseal').innerHTML = launchSealSVG('Lanternfish', '$LANT', { size: 76 });
  const view = makeView(reduced);
  const state = { round: null, wallet: 25n * SOL, my: null, t0: 0, lastTick: -1, paused: false };

  // ── form ──
  const bp = $('bprice'), ba = $('bamt');
  function readForm() {
    const tick = +bp.value, amount = BigInt(ba.value);
    const price = priceOf(tick), max = cost(price, amount, 0);
    const b = bucketFor(max);
    return { tick, amount, price, max, bucket: b, deposit: b < 0 ? null : BUCKETS[b] };
  }
  function syncForm() {
    const f = readForm();
    for (const el of [bp, ba]) el.style.setProperty('--fill', ((el.value - el.min) / (el.max - el.min)) * 100 + '%');
    $('bprice-o').textContent = fmtP(f.price);
    $('bamt-o').textContent = fmtN(f.amount);
    $('bmax').textContent = fmtSol(f.max, 2) + ' SOL';
    $('bdep').textContent = f.deposit ? fmtSol(f.deposit, f.deposit < SOL ? 1 : 0) + ' SOL' : 'Too big';
    $('bwal').textContent = fmtSol(state.wallet, 2) + ' SOL';
    const r = state.round, can = r && phase() === 'commit' && !state.my && f.deposit && f.deposit <= state.wallet;
    $('seal').disabled = !can;
    $('seal').querySelector('span').textContent = state.my ? 'Bid sealed' : !f.deposit || f.deposit > state.wallet ? 'Not enough in your wallet' : phase() !== 'commit' ? 'Bidding closed' : 'Seal my bid';
  }
  bp.addEventListener('input', syncForm); ba.addEventListener('input', syncForm);
  $('bidform').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = readForm(), r = state.round;
    if (!r || phase() !== 'commit' || state.my || !f.deposit || f.deposit > state.wallet) return;
    const salt = randomSalt();
    const bidder = YOU;
    const h = commitmentHash(r.auction.id, bidder, f.price, f.amount, salt);
    r.auction.commit(now(), bidder, 0, h, f.bucket);
    state.wallet -= f.deposit;
    state.my = { ...f, salt, hash: hex(h) };
    $('mycommit').hidden = false;
    $('myhash').textContent = '0x' + hex(h);
    $('seal').classList.add('stamp'); setTimeout(() => $('seal').classList.remove('stamp'), 300);
    sfx.stamp();
    addFeed(hex(h), f.deposit, true);
    view.drop(r.n++, true);
    syncForm();
  });
  $('result').addEventListener('click', (e) => { if (e.target.closest('[data-again]')) startRound(); });

  // ── simulated bidders ──
  const YOU = new Uint8Array(32).fill(0xaa);
  function makeSim(seed) {
    let s = seed >>> 0;
    const r = () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
    const n = 46 + Math.floor(r() * 16), out = [];
    for (let i = 0; i < n; i++) {
      const g = Math.abs((r() + r() + r() - 1.5) * 1.6);
      const tick = Math.min(40, Math.floor(3 + g * 11 + r() * 3));
      const amount = BigInt(Math.round((8 + Math.pow(r(), 1.7) * 110)) * 1000);
      out.push({ at: 0.6 + Math.pow(r(), 0.9) * (COMMIT - 1.6), tick, amount, who: i });
    }
    return out.sort((a, b) => a.at - b.at);
  }

  function now() { return (performance.now() - state.t0) / 1000; }
  function phase() { const t = now(); return t < COMMIT ? 'commit' : t < CLEAR ? 'reveal' : 'done'; }

  function startRound() {
    const id = randomSalt();
    state.round = {
      auction: new Auction({ id, supply: SUPPLY, minPrice: MIN, tickSize: TICK, decimals: 0, forfeitBps: 1000, lpBps: 2000, feeBps: 200, commitEnd: COMMIT, revealEnd: CLEAR - 0.2 }),
      sim: makeSim(Date.now() & 0xffffffff), next: 0, n: 0, secrets: [], revealed: false, cleared: false, ticks: new Set(),
    };
    if (state.my) state.my = null;
    state.t0 = performance.now();
    $('mycommit').hidden = true; $('result').hidden = true; $('roomcurve').hidden = true; $('reveal-big').hidden = true;
    $('feed').innerHTML = ''; $('nbids').textContent = '0'; $('nsol').textContent = '0';
    if (state.wallet < SOL) state.wallet = 25n * SOL;
    view.reset();
    syncForm();
  }

  function addFeed(h, dep, me = false) {
    const li = document.createElement('li'); if (me) li.className = 'me';
    li.innerHTML = `<span>${me ? 'you · ' : ''}${h.slice(0, 6)}…${h.slice(-6)}</span><span>${fmtSol(dep, dep < SOL ? 1 : 0)} SOL</span>`;
    const feed = $('feed'); feed.prepend(li); while (feed.children.length > 6) feed.lastChild.remove();
    const a = state.round.auction; let dsum = 0n; for (const c of a.commitments.values()) dsum += c.deposit;
    $('nbids').textContent = a.commitments.size; $('nsol').textContent = fmtSol(dsum, 1);
  }

  function step() {
    const r = state.round; if (!r) return;
    const t = now();
    // clock
    const left = Math.max(0, COMMIT - t);
    $('clock').textContent = t < COMMIT ? `00:${String(Math.ceil(left)).padStart(2, '0')}` : t < OPEN ? String(Math.ceil(OPEN - t)) : t < CLEAR ? 'Open' : 'Cleared';
    $('phase').textContent = t < COMMIT ? 'Bidding open · bids are sealed' : t < OPEN ? 'Window closed · revealing in' : t < CLEAR ? 'Every bid opens at once' : `Next auction in ${Math.max(0, Math.ceil(NEXT - t))}s`;
    // sim commits
    while (r.next < r.sim.length && r.sim[r.next].at <= t && t < COMMIT) {
      const s = r.sim[r.next++];
      const bidder = new Uint8Array(32); bidder[0] = s.who; bidder[1] = 7;
      const price = priceOf(s.tick), salt = randomSalt();
      const b = bucketFor(cost(price, s.amount, 0));
      const h = commitmentHash(r.auction.id, bidder, price, s.amount, salt);
      r.auction.commit(t, bidder, 0, h, b);
      r.secrets.push({ bidder, price, amount: s.amount, salt, noShow: (s.who * 2654435761 >>> 0) % 23 === 0 });
      addFeed(hex(h), BUCKETS[b]);
      view.drop(r.n++, false);
      sfx.drop(0.8 + (s.tick % 7) * 0.06);
    }
    // countdown ticks
    for (const at of [COMMIT, COMMIT + 1, COMMIT + 2]) if (t >= at && !r.ticks.has(at)) { r.ticks.add(at); sfx.tick(at === COMMIT + 2); bigText(String(OPEN - at), ''); syncForm(); }
    // reveal
    if (t >= OPEN && !r.revealed) {
      r.revealed = true;
      const a = r.auction;
      for (const s of r.secrets) if (!s.noShow) a.reveal(COMMIT + 1, s.bidder, 0, s.price, s.amount, s.salt);
      if (state.my) a.reveal(COMMIT + 1, YOU, 0, state.my.price, state.my.amount, state.my.salt);
      sfx.vault();
      bigText('Every bid, revealed', `${a.commitments.size} sealed bids · opened in the same instant`);
      view.open([...a.commitments.values()]);
    }
    if (t >= ARRANGE && !r.arranged) { r.arranged = true; $('reveal-big').hidden = true; view.arrange(); }
    if (t >= CLEAR && !r.cleared) {
      r.cleared = true;
      const a = r.auction;
      const res = a.finalize(CLEAR);
      a.settleAll();
      const fin = a.finish();
      view.clearing(res);
      showResult(res, fin);
      drawCurve(a, res);
      syncForm();
    }
    if (t >= NEXT) startRound();
  }

  function bigText(b, s) {
    const el = $('reveal-big'); el.hidden = false;
    el.innerHTML = `<div><b>${b}</b>${s ? `<span>${s}</span>` : ''}</div>`;
  }

  function showResult(res, fin) {
    const a = state.round.auction, el = $('result');
    const cleared = res.outcome === 'cleared';
    const ps = cleared ? fmtP(res.clearingPrice) : '–';
    let html;
    if (state.my) {
      const c = a.commitments.get(a.key(YOU, 0)), s = c.settled;
      state.wallet += s.refund;
      const won = s.tokens > 0n;
      const you = cost(state.my.price, state.my.amount, 0);
      html = `<h4>${won ? (s.tokens === state.my.amount ? 'You won every token you asked for.' : 'You won part of your bid.') : 'Your bid was below the price.'}</h4>
      <dl><div><dt>Clearing price</dt><dd>${ps}</dd></div><div><dt>Your top price</dt><dd>${fmtP(state.my.price)}</dd></div>
      <div><dt>Tokens won</dt><dd>${fmtN(s.tokens)}</dd></div><div><dt>You paid</dt><dd>${fmtSol(s.payment, 2)} SOL</dd></div>
      <div><dt>Refunded</dt><dd>${fmtSol(s.refund, 2)} SOL</dd></div><div><dt>Saved vs your bid</dt><dd>${won ? fmtSol(cost(state.my.price, s.tokens, 0) - s.payment, 2) + ' SOL' : '–'}</dd></div></dl>
      <p>${won ? `Everyone who won paid ${ps} SOL per 1,000 tokens, the same as you.` : `Your full ${fmtSol(c.deposit, c.deposit < SOL ? 1 : 0)} SOL deposit came back. Nothing was lost but time.`}${you > 0n ? '' : ''}</p>`;
    } else {
      html = `<h4>${cleared ? `Cleared at ${ps} SOL per 1k` : 'This auction failed'}</h4>
      <dl><div><dt>Tokens sold</dt><dd>${fmtN(fin.distributed)}</dd></div><div><dt>Raised</dt><dd>${fmtSol(fin.collected, 1)} SOL</dd></div>
      <div><dt>To the pool</dt><dd>${fmtSol(fin.lpSol, 1)} SOL</dd></div><div><dt>Forfeited by no-shows</dt><dd>${fmtSol(fin.forfeited, 2)} SOL</dd></div></dl>
      <p>You didn't bid this round. Seal one in the next auction.</p>`;
    }
    el.innerHTML = html + `<p><button class="btn ghost small" data-again type="button">Start the next auction now</button></p>`;
    el.hidden = false;
  }

  function drawCurve(a, res) {
    const box = $('roomcurve'); box.hidden = false;
    const cv = $('roomcurve-c'), dpr = Math.min(2, devicePixelRatio || 1);
    const W = cv.clientWidth, H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    const bids = [...a.commitments.values()].filter((c) => c.revealed && c.valid).sort((x, y) => (y.price > x.price ? 1 : y.price < x.price ? -1 : 0));
    const total = bids.reduce((s, c) => s + Number(c.amount), 0);
    const maxP = Math.max(...bids.map((c) => Number(c.price)), Number(MIN) * 2);
    const L = 56, R = 16, T = 22, B = 34, w = W - L - R, h = H - T - B;
    const xs = (v) => L + (v / Math.max(total, Number(SUPPLY) * 1.05)) * w, ys = (p) => T + h - (p / maxP) * h;
    g.font = '12px "JetBrains Mono", monospace'; g.fillStyle = '#a8998a'; g.strokeStyle = 'rgba(239,230,216,.1)';
    for (let i = 0; i <= 4; i++) { const p = (maxP * i) / 4, y = ys(p); g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke(); g.fillText((p * 1000 / 1e9).toFixed(3), 6, y + 4); }
    let x = 0;
    for (const c of bids) {
      const x0 = xs(x), x1 = xs(x + Number(c.amount)); x += Number(c.amount);
      const st = res.outcome !== 'cleared' ? 'lose' : c.tick > res.clearingTick ? 'win' : c.tick === res.clearingTick ? 'mar' : 'lose';
      const me = c.bidder[0] === 0xaa && c.bidder[1] === 0xaa;
      g.fillStyle = me ? '#fff1c8' : st === 'win' ? '#d9b26f' : st === 'mar' ? '#9c7a3e' : '#3a2c2f';
      g.fillRect(x0 + 0.5, ys(Number(c.price)), Math.max(1, x1 - x0 - 1), T + h - ys(Number(c.price)));
      if (me) { g.fillStyle = '#fff1c8'; g.fillText('you', x0, ys(Number(c.price)) - 6); }
    }
    const sx = xs(Number(SUPPLY));
    g.strokeStyle = '#d9b26f'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(sx, T); g.lineTo(sx, T + h); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#d9b26f'; g.fillText('tokens for sale', Math.min(sx + 6, W - 120), T + 12);
    if (res.outcome === 'cleared') {
      const cy = ys(Number(res.clearingPrice));
      g.strokeStyle = '#e8433a'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(L, cy); g.lineTo(W - R, cy); g.stroke();
      g.fillStyle = '#e8433a'; g.font = 'italic 800 18px "Bodoni Moda", serif'; g.fillText(`one price: ${(Number(res.clearingPrice) * 1000 / 1e9).toFixed(3)} SOL per 1k`, L + 8, cy - 8);
    }
    g.fillStyle = '#a8998a'; g.font = '12px "Hanken Grotesk", sans-serif'; g.fillText('bids, highest price first → (width = tokens asked for)', L, H - 10);
  }

  // ── loop ──
  let visible = false, raf = 0;
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf) loop(); }, { rootMargin: '200px' });
  io.observe($('room'));
  function loop() {
    raf = 0; if (!visible) return;
    step(); view.frame(now());
    raf = requestAnimationFrame(loop);
  }
  startRound();
  // keep the auction running in the background so it's mid-round when you arrive
  setInterval(() => { if (!visible) step(); }, 500);
}

// ────────────────────────── 3D view ──────────────────────────
function makeView(reduced) {
  const canvas = $('roomgl');
  let gl = null;
  try { gl = canvas.getContext('webgl2') || canvas.getContext('webgl'); } catch { gl = null; }
  if (!gl) return domView();
  const api = { drop() {}, open() {}, arrange() {}, clearing() {}, reset() {}, frame() {} };
  import('three').then((THREE) => import('./vendor-addons.js').then(({ RoomEnvironment }) => build3D(THREE, RoomEnvironment, canvas, api, reduced)))
    .catch((e) => { console.warn('3D unavailable, using fallback', e); Object.assign(api, domView()); canvas.hidden = true; });
  return api;
}

function domView() {
  const box = $('roomfallback'); box.hidden = false;
  box.innerHTML = '<div class="dv" style="display:flex;flex-wrap:wrap;gap:8px;max-width:80%;justify-content:center"></div>';
  const dv = box.firstChild;
  const dot = (me) => `<i style="width:26px;height:26px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#e8433a,#b3121f 55%,#5c0a12);${me ? 'box-shadow:0 0 0 3px #f4dca2' : ''}"></i>`;
  return {
    drop(i, me) { dv.insertAdjacentHTML('beforeend', dot(me)); },
    open() { dv.querySelectorAll('i').forEach((i) => { i.style.background = 'radial-gradient(circle,#fff1c8,#d9b26f)'; }); },
    arrange() {}, clearing() {}, frame() {},
    reset() { dv.innerHTML = ''; },
  };
}

function build3D(THREE, RoomEnvironment, canvas, api, reduced) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  let dpr = Math.min(1.75, devicePixelRatio || 1);
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0406);
  scene.fog = new THREE.FogExp2(0x0a0406, 0.045);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.45;
  const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight(0x6a4048, 0x080305, 0.8));
  const spot = new THREE.SpotLight(0xffe2b8, 40, 30, 0.5, 0.6, 1.3); spot.position.set(0, 10, 2); scene.add(spot, spot.target);
  const red = new THREE.PointLight(0xff3030, 4, 10, 1.5); red.position.set(0, 1.5, 2.5); scene.add(red);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshStandardMaterial({ color: 0x0c0607, roughness: 0.35, metalness: 0.7 }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);

  // vault
  const VW = 3.0, VH = 3.2;
  const vault = new THREE.Group(); scene.add(vault);
  const edgeM = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.05, 0.45) });
  const glassM = new THREE.MeshPhysicalMaterial({ color: 0x2a1219, roughness: 0.05, transparent: true, opacity: 0.28, side: THREE.DoubleSide, clearcoat: 1, depthWrite: false, envMapIntensity: 2 });
  const panels = [];
  for (let s = 0; s < 4; s++) {
    const pivot = new THREE.Group(); pivot.rotation.y = s * Math.PI / 2;
    const hinge = new THREE.Group(); hinge.position.set(0, 0.06, VW / 2); pivot.add(hinge);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(VW, VH), glassM); pane.position.y = VH / 2; hinge.add(pane);
    const e1 = new THREE.Mesh(new THREE.BoxGeometry(0.035, VH, 0.035), edgeM); e1.position.set(-VW / 2, VH / 2, 0); hinge.add(e1);
    const e2 = new THREE.Mesh(new THREE.BoxGeometry(VW, 0.035, 0.035), edgeM); e2.position.set(0, VH, 0); hinge.add(e2);
    const e3 = new THREE.Mesh(new THREE.BoxGeometry(VW, 0.035, 0.035), edgeM); e3.position.set(0, 0, 0); hinge.add(e3);
    vault.add(pivot); panels.push(hinge);
  }
  // light shaft
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.4, 10, 40, 1, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uI: { value: 1 } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec2 vUv; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vN=normalize(mat3(modelMatrix)*normal); vV=normalize(cameraPosition-w.xyz); gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: 'uniform float uI; varying vec3 vN; varying vec3 vV; varying vec2 vUv; void main(){ float f=pow(abs(dot(vN,vV)),2.); gl_FragColor=vec4(vec3(1.,.78,.5)*f*smoothstep(0.,.6,vUv.y)*.12*uI,1.); }',
  }));
  shaft.position.y = 7; scene.add(shaft);

  // bots circling blind
  const NB = reduced ? 0 : 140;
  const bots = new THREE.InstancedMesh(new THREE.ConeGeometry(0.03, 0.22, 3).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.12, 0.55, 0.62) }), Math.max(1, NB));
  bots.count = NB; scene.add(bots);
  const bp = Array.from({ length: NB }, (_, i) => ({ r: 2.5 + Math.random() * 1.6, w: (Math.random() < 0.5 ? -1 : 1) * (0.15 + Math.random() * 0.35), ph: Math.random() * 6.28, y: 0.4 + Math.random() * 3, bump: 0 }));

  // orbs
  const waxM = new THREE.MeshStandardMaterial({ color: 0xa3101c, roughness: 0.38, metalness: 0.05, emissive: 0x2a0205 });
  const ringM = new THREE.MeshStandardMaterial({ color: 0xe0b86f, metalness: 1, roughness: 0.25 });
  const meM = new THREE.MeshStandardMaterial({ color: 0xe8b860, roughness: 0.3, metalness: 0.6, emissive: 0x5a3a08 });
  const orbGeo = new THREE.SphereGeometry(0.15, 28, 16), ringGeo = new THREE.TorusGeometry(0.153, 0.008, 6, 40);
  const coreGeo = new THREE.IcosahedronGeometry(0.07, 1), coreM = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 1.25, 0.5) });
  const barGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  let orbs = [];
  const sparks = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(600 * 3), 3)),
    new THREE.PointsMaterial({ color: new THREE.Color(1.6, 0.4, 0.3), size: 0.05, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  sparks.frustumCulled = false; scene.add(sparks);
  const sv = new Float32Array(600 * 3);
  const clearM = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.15, 0.18), transparent: true, opacity: 0 });
  const clearLine = new THREE.Mesh(new THREE.BoxGeometry(1, 0.03, 1.2).translate(0.5, 0, 0), clearM); scene.add(clearLine); clearLine.visible = false;
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 2).translate(0.5, 0, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 0.05, 0.08), transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  glow.rotation.x = -Math.PI / 2; clearLine.add(glow);

  let tOpen = -1, tArr = -1, tClear = -1, clearY = 0, layout = null, curT = 0;
  const pile = (i) => { const layer = Math.floor(i / 25), k = i % 25; return new THREE.Vector3(((k % 5) - 2) * 0.52 + (layer % 2) * 0.12, 0.2 + layer * 0.3, (Math.floor(k / 5) - 2) * 0.52 + (layer % 2) * 0.12); };

  api.reset = () => {
    for (const o of orbs) { scene.remove(o.g, o.core, o.bar); }
    orbs = []; tOpen = tArr = tClear = -1; layout = null; clearLine.visible = false;
    panels.forEach((p) => (p.rotation.x = 0));
  };
  api.drop = (i, me) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(orbGeo, me ? meM : waxM));
    const ring = new THREE.Mesh(ringGeo, ringM); ring.rotation.set(Math.random() * 3, Math.random() * 3, 0); g.add(ring);
    const land = pile(i);
    g.position.set(land.x, 9, land.z); scene.add(g);
    const core = new THREE.Mesh(coreGeo, me ? new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.2, 1.8) }) : coreM); core.visible = false; scene.add(core);
    orbs.push({ g, core, land, t: curT, me, bar: null, c: null });
  };
  api.open = (commits) => {
    tOpen = curT;
    // match commitments to orbs by order
    commits.forEach((c, i) => { if (orbs[i]) orbs[i].c = c; });
    const pa = sparks.geometry.attributes.position.array;
    for (let i = 0; i < 600; i++) { const o = orbs[i % Math.max(1, orbs.length)]; if (!o) break; pa.set([o.land.x, o.land.y, o.land.z], i * 3); const d = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(1.5 + Math.random() * 3); sv.set([d.x, d.y, d.z], i * 3); }
    sparks.geometry.attributes.position.needsUpdate = true;
  };
  api.arrange = () => {
    tArr = curT;
    const valid = orbs.filter((o) => o.c && o.c.revealed && o.c.valid).sort((a, b) => (b.c.price > a.c.price ? 1 : b.c.price < a.c.price ? -1 : 0));
    const total = valid.reduce((s, o) => s + Number(o.c.amount), 0) || 1;
    const span = Math.min(8.4, 3 + valid.length * 0.12), ws = span / Math.max(total, Number(SUPPLY) * 1.05);
    const maxP = Math.max(...valid.map((o) => Number(o.c.price)), 1);
    let x = -span / 2;
    for (const o of valid) {
      const w = Number(o.c.amount) * ws, h = (Number(o.c.price) / maxP) * 2.8;
      o.target = { x: x + w / 2, w, h }; x += w;
      o.bar = new THREE.Mesh(barGeo, new THREE.MeshStandardMaterial({ color: 0x2a1a0c, metalness: 0.8, roughness: 0.3, emissive: o.me ? new THREE.Color(0.8, 0.7, 0.5) : new THREE.Color(0.2, 0.13, 0.04) }));
      o.bar.position.set(o.target.x, 0, 0); o.bar.scale.set(w * 0.92, 0.0001, 0.6); scene.add(o.bar);
    }
    layout = { span, ws, maxP, left: -span / 2 };
  };
  api.clearing = (res) => {
    tClear = curT;
    if (!layout || res.outcome !== 'cleared') return;
    clearY = (Number(res.clearingPrice) / layout.maxP) * 2.8;
    clearLine.position.set(layout.left - 0.3, clearY, 0); clearLine.visible = true;
    for (const o of orbs) if (o.bar) o.status = o.c.tick > res.clearingTick ? 'win' : o.c.tick === res.clearingTick ? 'mar' : 'lose';
  };

  const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
  const tmp = new THREE.Object3D();
  let pointer = { x: 0, y: 0 };
  canvas.parentElement.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); pointer.x = (e.clientX - r.left) / r.width - 0.5; pointer.y = (e.clientY - r.top) / r.height - 0.5; });

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) { renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
  }
  // adaptive quality: drop resolution if we can't hold ~45fps
  let fpsN = 0, fpsT = performance.now(), last = performance.now();
  api.frame = (t) => {
    curT = t;
    const nowMs = performance.now(), dt = Math.min(0.05, (nowMs - last) / 1000); last = nowMs;
    fpsN++; if (nowMs - fpsT > 2000) { const fps = (fpsN * 1000) / (nowMs - fpsT); if (fps < 42 && dpr > 1) { dpr = 1; renderer.setPixelRatio(1); } fpsN = 0; fpsT = nowMs; }
    resize();
    const opened = tOpen >= 0 ? ease((t - tOpen) / 0.8) : 0;
    panels.forEach((p) => (p.rotation.x = opened * (Math.PI / 2 - 0.03)));
    glassM.opacity = 0.28 * (1 - opened);
    shaft.material.uniforms.uI.value = tOpen >= 0 ? 1 + 4 * Math.exp(-(t - tOpen) * 2) : 1;
    // orbs
    for (const o of orbs) {
      const age = t - o.t;
      if (tOpen < 0) {
        const fall = 0.75;
        const u = Math.min(1, age / fall);
        o.g.position.y = u < 1 ? o.land.y + (9 - o.land.y) * (1 - u * u) : o.land.y + Math.abs(Math.sin((age - fall) * 14)) * 0.08 * Math.exp(-(age - fall) * 7);
        o.g.visible = true; o.core.visible = false;
      } else {
        const ta = t - tOpen;
        o.g.visible = ta < 0.12; o.g.scale.setScalar(1 + ta * 3);
        o.core.visible = ta >= 0.05 && (!o.bar || tArr < 0 || t - tArr < 1.6) && !!o.c?.valid;
        if (tArr < 0) {
          const up = ease(ta / 1.4);
          o.core.position.set(o.land.x * (1 + up * 0.8), o.land.y + up * (1.6 + (o.land.x * 7 + o.land.z * 3) % 1), o.land.z * (1 + up * 0.5));
        } else if (o.bar) {
          const u = ease((t - tArr) / 1.2), g = ease((t - tArr - 0.6) / 0.9);
          o.core.position.lerp(new THREE.Vector3(o.target.x, o.target.h * g + 0.1, 0), u * 0.25);
          o.bar.scale.y = Math.max(0.0001, o.target.h * g);
        }
        o.core.rotation.set(t * 1.3, t, 0);
      }
      if (o.bar && tClear >= 0 && o.status) {
        const w = ease((t - tClear - 0.6) / 0.8);
        const tgt = o.me ? [1.3, 1.15, 0.85] : o.status === 'win' ? [0.6, 0.38, 0.1] : o.status === 'mar' ? [0.34, 0.2, 0.05] : [0.01, 0.01, 0.01];
        const e = o.bar.material.emissive; e.setRGB(e.r + (tgt[0] - e.r) * w * 0.1, e.g + (tgt[1] - e.g) * w * 0.1, e.b + (tgt[2] - e.b) * w * 0.1);
        if (o.status === 'lose') o.bar.material.color.setRGB(0.04, 0.03, 0.035);
      }
    }
    // sparks
    const sa = tOpen >= 0 ? t - tOpen : 99;
    sparks.visible = sa < 2;
    if (sparks.visible) { const pa = sparks.geometry.attributes.position.array; for (let i = 0; i < 1800; i += 3) { sv[i + 1] -= 6 * dt; pa[i] += sv[i] * dt; pa[i + 1] = Math.max(0.02, pa[i + 1] + sv[i + 1] * dt); pa[i + 2] += sv[i + 2] * dt; } sparks.geometry.attributes.position.needsUpdate = true; sparks.material.opacity = Math.max(0, 1 - sa / 2); }
    // clearing line
    if (clearLine.visible) { const u = ease((t - tClear) / 0.8); clearLine.scale.x = Math.max(0.001, (layout.span + 0.6) * u); clearM.opacity = u; }
    // bots
    for (let i = 0; i < NB; i++) {
      const b = bp[i], a = b.ph + t * b.w;
      const blast = tOpen >= 0 ? ease((t - tOpen) / 1.5) * 8 : 0;
      const r = b.r + Math.sin(t * 0.7 + i) * 0.3 + blast;
      tmp.position.set(Math.cos(a) * r, b.y + Math.sin(t * 0.9 + i) * 0.2, Math.sin(a) * r);
      tmp.lookAt(Math.cos(a + 0.1 * Math.sign(b.w)) * r, tmp.position.y, Math.sin(a + 0.1 * Math.sign(b.w)) * r);
      tmp.scale.setScalar(tOpen >= 0 ? Math.max(0.001, 1 - (t - tOpen) / 1.2) : 1);
      tmp.updateMatrix(); bots.setMatrixAt(i, tmp.matrix);
    }
    bots.instanceMatrix.needsUpdate = true;
    // camera: gentle orbit + pointer parallax; pull back for the curve
    const back = tArr >= 0 ? ease((t - tArr) / 1.5) : 0;
    const narrow = cam.aspect < 1 ? 1.12 : 1;
    const ang = (reduced ? 0 : Math.sin(t * 0.12) * 0.35) + pointer.x * 0.35 - back * Math.sin(t * 0.12) * 0.35;
    const dist = (9.8 + back * 2.4) * narrow;
    cam.position.set(Math.sin(ang) * dist, 3.3 + back * 0.4 - pointer.y * 0.8, Math.cos(ang) * dist);
    cam.lookAt(0, 1.45 + back * 0.05, 0);
    renderer.render(scene, cam);
  };
}
