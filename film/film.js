// BLINDBID — the scroll film, as one continuous, deterministic 36-second
// three.js shot. Rendered frame by frame in headless Chromium (render.mjs),
// then cut into five chapters + a trailer with ffmpeg.
//
//  0– 8  FRENZY   a fresh token; a bot swarm tears in; a human gets wrecked
//  8–16  SEALED   time freezes; a vault rises; sealed wax bids drop in; bots go blind
// 16–22  REVEAL   countdown; the vault opens; every seal cracks at once
// 22–29  ONE PRICE bids sort into a demand curve; the clearing line slices through
// 29–36  LAUNCH   the token settles calmly into its pool

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { AfterimagePass } from 'three/addons/postprocessing/AfterimagePass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { markSVG, rng } from '../site/js/seal.js';
import { clear, MAX_TICKS } from '../engine/blindbid.js';

const q = new URLSearchParams(location.search);
const W = +q.get('w') || 1280, H = +q.get('h') || 720;
const PORTRAIT = H > W;
const FPS = 30, DT = 1 / FPS, DURATION = 36;
const GRAIN = q.has('grain') ? 1 : 0;

// ───────── helpers ─────────
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const eOut = (t) => 1 - Math.pow(1 - clamp(t), 3);
const eInOut = (t) => { t = clamp(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const pulse = (t, at, w) => Math.exp(-Math.pow((t - at) / w, 2));
const decay = (t, at, k) => (t < at ? 0 : Math.exp(-(t - at) * k));
const R = rng(1337);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ───────── renderer / scene ─────────
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x060305);
scene.fog = new THREE.FogExp2(0x060305, 0.028);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;

const camera = new THREE.PerspectiveCamera(PORTRAIT ? 58 : 38, W / H, 0.05, 200);

const hemi = new THREE.HemisphereLight(0x5a3a40, 0x050203, 0.5);
scene.add(hemi);
const key = new THREE.SpotLight(0xffe2b8, 0, 40, 0.42, 0.6, 1.2);
key.position.set(0, 14, 0); key.target.position.set(0, 0, 0);
scene.add(key, key.target);
const cyanLight = new THREE.PointLight(0x4df3ff, 0, 14, 1.6);
cyanLight.position.set(0, 2, 1.5); scene.add(cyanLight);
const warmLight = new THREE.PointLight(0xff7a4a, 0, 6, 1.5); scene.add(warmLight);
const redLight = new THREE.PointLight(0xff2b2b, 0, 12, 1.4); redLight.position.set(0, 2, 2.5); scene.add(redLight);
const fill = new THREE.DirectionalLight(0xffd9b0, 0.6); fill.position.set(-4, 6, 8); scene.add(fill);

// floor
const floor = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.MeshStandardMaterial({ color: 0x0b0608, roughness: 0.32, metalness: 0.75 }));
floor.rotation.x = -Math.PI / 2; scene.add(floor);
const grid = new THREE.GridHelper(80, 80, 0x3a1a1e, 0x24100f);
grid.material.transparent = true; grid.material.opacity = 0.18; grid.position.y = 0.003; scene.add(grid);

// ───────── textures ─────────
async function svgToCanvas(svg, w, h, bg, draw) {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  draw(g, img);
  return c;
}
function textTex(str, { w = 256, h = 96, size = 64, color = '#f4dca2', font = "800 italic SIZEpx 'Bodoni Moda'" } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.font = font.replace('SIZE', size); g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = color; g.shadowBlur = 12; g.fillStyle = color; g.fillText(str, w / 2, h / 2 + 4);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ───────── bids: run the real engine ─────────
const BIDS = (() => {
  const r = rng(42), out = [];
  for (let i = 0; i < 24; i++) {
    const tick = Math.floor(Math.pow(r(), 1.35) * 24);
    out.push({ tick, price: 20 + tick * 2, amount: 2 + Math.floor(r() * 8) });
  }
  return out;
})();
const SUPPLY = 80;
const RESULT = (() => {
  const demand = Array(MAX_TICKS).fill(0n);
  for (const b of BIDS) demand[b.tick] += BigInt(b.amount);
  return clear(demand, BigInt(SUPPLY), 20n, 2n, 0);
})();
const CLEAR_TICK = RESULT.clearingTick, CLEAR_PRICE = Number(RESULT.clearingPrice);
window.FILM_RESULT = { CLEAR_PRICE, BIDS };

// ───────── build world ─────────
const world = {};

async function build() {
  await document.fonts.load("800 italic 64px 'Bodoni Moda'");
  await document.fonts.load("500 20px 'JetBrains Mono'");

  // coin
  const faceC = document.createElement('canvas'); faceC.width = faceC.height = 512;
  { const g = faceC.getContext('2d');
    const grd = g.createRadialGradient(200, 180, 20, 256, 256, 280); grd.addColorStop(0, '#fff1c8'); grd.addColorStop(0.5, '#d9b26f'); grd.addColorStop(1, '#6b4a1c');
    g.fillStyle = grd; g.fillRect(0, 0, 512, 512);
    g.strokeStyle = 'rgba(60,35,10,.8)'; g.lineWidth = 10; g.beginPath(); g.arc(256, 256, 226, 0, 7); g.stroke();
    g.lineWidth = 3; g.beginPath(); g.arc(256, 256, 200, 0, 7); g.stroke();
    for (let i = 0; i < 120; i++) { const a = i / 120 * Math.PI * 2; g.beginPath(); g.moveTo(256 + Math.cos(a) * 232, 256 + Math.sin(a) * 232); g.lineTo(256 + Math.cos(a) * 250, 256 + Math.sin(a) * 250); g.stroke(); }
    g.fillStyle = 'rgba(60,35,10,.9)'; g.font = "800 italic 150px 'Bodoni Moda'"; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('$N', 256, 262); }
  const faceT = new THREE.CanvasTexture(faceC); faceT.colorSpace = THREE.SRGBColorSpace;
  const gold = new THREE.MeshStandardMaterial({ color: 0xd9b26f, metalness: 1, roughness: 0.28, emissive: 0x2a1a05 });
  const faceM = new THREE.MeshStandardMaterial({ map: faceT, metalness: 0.9, roughness: 0.32, emissive: 0xffffff, emissiveMap: faceT, emissiveIntensity: 0.12 });
  const coin = new THREE.Group();
  const coinMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.14, 96), [gold, faceM, faceM]);
  coin.add(coinMesh); scene.add(coin);
  world.coin = coin; world.coinMesh = coinMesh;

  // bots
  const NB = PORTRAIT ? 480 : 580;
  const botGeo = new THREE.ConeGeometry(0.03, 0.26, 3); botGeo.rotateX(Math.PI / 2);
  const bots = new THREE.InstancedMesh(botGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), NB);
  bots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bots.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NB * 3), 3);
  bots.frustumCulled = false; scene.add(bots);
  const B = { n: NB, pos: new Float32Array(NB * 3), vel: new Float32Array(NB * 3), r: [], w: [], ph: [], y: [], tilt: [], spawn: [], att: [], blast: false };
  for (let i = 0; i < NB; i++) {
    const a = R() * Math.PI * 2, el = (R() - 0.3) * 0.9, d = 18 + R() * 10;
    B.pos.set([Math.cos(a) * d * Math.cos(el), 1 + Math.abs(Math.sin(el)) * d * 0.5, Math.sin(a) * d * Math.cos(el) - 4], i * 3);
    B.r.push(1.25 + Math.pow(R(), 1.6) * 2.7); B.w.push((R() < 0.5 ? -1 : 1) * (1.3 + R() * 1.7));
    B.ph.push(R() * Math.PI * 2); B.y.push(1 + (R() - 0.5) * 2.4); B.tilt.push((R() - 0.5) * 0.9);
    B.spawn.push(1.0 + R() * 1.5); B.att.push(R() < 0.36);
  }
  world.bots = bots; world.B = B;

  // candles
  const NC = 44;
  const candles = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, fog: false }), NC);
  candles.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NC * 3), 3);
  candles.frustumCulled = false; scene.add(candles); world.candles = candles; world.NC = NC;

  // human
  const human = new THREE.Mesh(new THREE.SphereGeometry(0.17, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.25, 0.8) }));
  scene.add(human); world.human = human;
  const NF = 180;
  const frags = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.045), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.0, 0.55) }), NF);
  frags.frustumCulled = false; scene.add(frags);
  world.frags = frags; world.F = { n: NF, pos: new Float32Array(NF * 3), vel: new Float32Array(NF * 3), spawned: false };

  // rings
  world.rings = [];
  const ringGeo = new THREE.TorusGeometry(1, 0.012, 8, 128);
  world.ring = (t0, pos, color, maxS, dur, axis = 'y') => {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    m.position.copy(pos); if (axis === 'y') m.rotation.x = Math.PI / 2; m.visible = false;
    scene.add(m); world.rings.push({ m, t0, maxS, dur });
  };

  // vault
  const vault = new THREE.Group(); scene.add(vault); world.vault = vault;
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x2a1219, metalness: 0.1, roughness: 0.06, transparent: true, opacity: 0.32, envMapIntensity: 2.2, side: THREE.DoubleSide, clearcoat: 1, depthWrite: false });
  const edgeM = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 1.4, 0.6) });
  world.edgeM = edgeM;
  const VW = 3.2, VH = 4.2, e = 0.045;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(VW + 0.6, 0.24, VW + 0.6), new THREE.MeshStandardMaterial({ color: 0x070304, metalness: 0.3, roughness: 0.7 }));
  plinth.position.y = 0.12; vault.add(plinth);
  const trim = new THREE.Mesh(new THREE.BoxGeometry(VW + 0.64, 0.03, VW + 0.64), edgeM); trim.position.y = 0.245; vault.add(trim);
  world.panels = [];
  for (let s = 0; s < 4; s++) {
    const ang = s * Math.PI / 2;
    const pivot = new THREE.Group();
    pivot.rotation.y = ang;
    const hinge = new THREE.Group(); hinge.position.set(0, 0.25, VW / 2); pivot.add(hinge);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(VW, VH), glass.clone()); pane.position.y = VH / 2; hinge.add(pane);
    const left = new THREE.Mesh(new THREE.BoxGeometry(e, VH, e), edgeM); left.position.set(-VW / 2, VH / 2, 0); hinge.add(left);
    const top = new THREE.Mesh(new THREE.BoxGeometry(VW, e, e), edgeM); top.position.set(0, VH, 0); hinge.add(top);
    vault.add(pivot); world.panels.push({ hinge, pane });
  }
  // light shaft
  const shaftM = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uI: { value: 0 }, uT: { value: 0 }, uC: { value: new THREE.Color(1.0, 0.78, 0.5) } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv=uv; vec4 wp=modelMatrix*vec4(position,1.); vN=normalize(mat3(modelMatrix)*normal); vV=normalize(cameraPosition-wp.xyz); gl_Position=projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: `uniform float uI,uT; uniform vec3 uC; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      float h(float x){return fract(sin(x*91.7)*43758.5);}
      void main(){ float f=pow(abs(dot(vN,vV)),2.2); float g=smoothstep(0.,0.25,vUv.y)*smoothstep(1.,.55,vUv.y)*0.6+smoothstep(.3,1.,vUv.y)*.6;
        float s=0.75+0.25*sin(vUv.x*60.+uT*.7)*sin(vUv.x*23.-uT*.4);
        gl_FragColor=vec4(uC*f*g*s*uI*0.16,1.); }`,
  });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.75, 13, 64, 1, true), shaftM);
  shaft.position.y = 8.4; scene.add(shaft); world.shaft = shaft;
  const ND = 500, dpos = new Float32Array(ND * 3);
  for (let i = 0; i < ND; i++) { const a = R() * 6.283, rr = Math.sqrt(R()) * 1.5, y = R() * 13; dpos.set([Math.cos(a) * rr * (0.5 + y / 26), y + 0.5, Math.sin(a) * rr * (0.5 + y / 26)], i * 3); }
  const dust = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(dpos, 3)),
    new THREE.PointsMaterial({ color: new THREE.Color(1.6, 1.2, 0.7), size: 0.035, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(dust); world.dust = dust;

  // force field (the bots hit an invisible wall)
  const ffM = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uHits: { value: Array.from({ length: 12 }, () => new THREE.Vector4(0, -99, 0, -99)) }, uT: { value: 0 }, uA: { value: 0 } },
    vertexShader: `varying vec3 vW; varying vec3 vN; varying vec3 vV; void main(){ vec4 wp=modelMatrix*vec4(position,1.); vW=wp.xyz; vN=normalize(mat3(modelMatrix)*normal); vV=normalize(cameraPosition-wp.xyz); gl_Position=projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: `uniform vec4 uHits[12]; uniform float uT,uA; varying vec3 vW; varying vec3 vN; varying vec3 vV;
      void main(){ float a=0.; for(int i=0;i<12;i++){ float age=uT-uHits[i].w; if(age<0.||age>1.2) continue; float d=distance(vW,uHits[i].xyz); float ring=exp(-pow((d-age*1.6)*7.,2.))*(1.-age/1.2); a+=ring+exp(-d*d*10.)*(1.-age/1.2)*.6; }
        float rim=pow(1.-abs(dot(vN,vV)),3.)*.12*uA;
        vec2 hx=vec2(atan(vW.z,vW.x)*8.,vW.y*5.); float hex=smoothstep(.92,1.,max(abs(fract(hx.x)-.5),abs(fract(hx.y)-.5))*2.);
        gl_FragColor=vec4(vec3(.3,1.1,1.2)*(a*(.5+hex*.8)*uA)+vec3(.9,.25,.25)*rim,1.); }`,
  });
  const ff = new THREE.Mesh(new THREE.SphereGeometry(3.05, 64, 32), ffM); ff.position.set(0, 2, 0); scene.add(ff);
  world.ff = ff; world.hitIdx = 0;

  // orbs (sealed bids)
  const bumpC = await svgToCanvas(markSVG({ wax: '#777', deep: '#333', ink: '#fff', seed: 3 }), 1024, 512, '#555', (g, img) => {
    g.drawImage(img, 512 - 180, 256 - 180 * 0.5 - 40, 360, 270);
  });
  const bumpT = new THREE.CanvasTexture(bumpC);
  const colC = await svgToCanvas(markSVG({ seed: 3 }), 1024, 512, '#9a0f1b', (g, img) => {
    const grd = g.createLinearGradient(0, 0, 0, 512); grd.addColorStop(0, '#c0242c'); grd.addColorStop(0.5, '#8f0d18'); grd.addColorStop(1, '#4a0710');
    g.fillStyle = grd; g.fillRect(0, 0, 1024, 512); g.globalAlpha = 0.9; g.drawImage(img, 512 - 180, 256 - 180 * 0.5 - 40, 360, 270);
  });
  const colT = new THREE.CanvasTexture(colC); colT.colorSpace = THREE.SRGBColorSpace;
  const waxM = new THREE.MeshPhysicalMaterial({ map: colT, bumpMap: bumpT, bumpScale: 2.2, roughness: 0.36, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.3, sheen: 0.6, sheenColor: new THREE.Color(0xff5a48), emissive: 0x3a0306, emissiveIntensity: 1 });
  const bandM = new THREE.MeshStandardMaterial({ color: 0xe0b86f, metalness: 1, roughness: 0.22, emissive: 0x3a2508 });
  const orbGeo = new THREE.SphereGeometry(0.28, 48, 24);
  const bandGeo = new THREE.TorusGeometry(0.284, 0.014, 8, 64);
  const halfTop = new THREE.SphereGeometry(0.28, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const halfBot = new THREE.SphereGeometry(0.28, 32, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  const coreGeo = new THREE.IcosahedronGeometry(0.13, 1);
  const coreM = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.2, 0.5) });
  const innerM = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.6, 0.6), side: THREE.BackSide });
  world.orbs = [];
  const layers = [[3, 0.32], [3, 0.86], [2, 1.4]];
  const pile = [];
  for (const [n, y] of layers) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const off = n === 2 ? 0.4 : 0;
    pile.push(V((i - (n - 1) / 2) * 0.8 + (R() - 0.5) * 0.08 + off * 0, y, (j - (n - 1) / 2) * 0.8 + (R() - 0.5) * 0.08));
  }
  pile.length = 24 > pile.length ? pile.length : 24;
  while (pile.length < 24) pile.push(V((R() - 0.5) * 1.2, 1.9, (R() - 0.5) * 1.2));
  // cloud positions (fibonacci sphere)
  const cloud = [];
  for (let i = 0; i < 24; i++) {
    const y = 1 - (i / 23) * 2, rr = Math.sqrt(1 - y * y), th = i * 2.39996;
    cloud.push(V(Math.cos(th) * rr * 3.1, 3.9 + y * 1.9, Math.sin(th) * rr * 1.8));
  }
  for (let k = 0; k < 24; k++) {
    const g = new THREE.Group();
    const orb = new THREE.Mesh(orbGeo, waxM); g.add(orb);
    const band = new THREE.Mesh(bandGeo, bandM); band.rotation.set(R() * 3, R() * 3, 0); g.add(band);
    g.rotation.set((R() - 0.5) * 0.8, R() * 6.28, (R() - 0.5) * 0.5);
    g.visible = false; scene.add(g);
    const ht = new THREE.Group(); ht.add(new THREE.Mesh(halfTop, waxM), new THREE.Mesh(halfTop, innerM));
    const hb = new THREE.Group(); hb.add(new THREE.Mesh(halfBot, waxM), new THREE.Mesh(halfBot, innerM));
    ht.visible = hb.visible = false; scene.add(ht, hb);
    const core = new THREE.Mesh(coreGeo, coreM); core.visible = false; scene.add(core);
    const bid = BIDS[k];
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTex('0.' + String(bid.price).padStart(3, '0')), transparent: true, depthWrite: false, opacity: 0, fog: false }));
    label.scale.set(0.62, 0.23, 1); scene.add(label);
    const H0 = 12.5, g0 = 18, land = pile[k];
    const tLand = 11.3 + 4.4 * Math.pow(k / 23, 0.78);
    const fall = Math.sqrt((2 * (H0 - land.y)) / g0);
    const axis = V(R() - 0.5, R() - 0.5, R() - 0.5).normalize();
    world.orbs.push({ g, ht, hb, core, label, land, tLand, fall, g0, axis, cloud: cloud[k], spin: V(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(8), bid, landed: false });
  }
  // shards
  const NS = 24 * 10;
  const shards = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.06), waxM, NS); shards.frustumCulled = false; scene.add(shards);
  world.shards = shards; world.S = { n: NS, pos: new Float32Array(NS * 3), vel: new Float32Array(NS * 3), rot: new Float32Array(NS * 3), spawned: false };
  world.coreBase = [];

  // demand curve bars
  const sorted = BIDS.map((b, i) => ({ ...b, i })).sort((a, b) => b.price - a.price || b.amount - a.amount);
  const total = BIDS.reduce((s, b) => s + b.amount, 0);
  const SPAN = PORTRAIT ? 7.6 : 13.2;
  const ws = SPAN / total, hs = 4.6 / Math.max(...BIDS.map((b) => b.price));
  const left = -SPAN / 2;
  world.bar = { ws, hs, left, SPAN, yc: CLEAR_PRICE * hs, supplyX: left + SUPPLY * ws };
  let cum = 0;
  world.bars = sorted.map((b, rank) => {
    const x = left + (cum + b.amount / 2) * ws; cum += b.amount;
    const h = b.price * hs;
    const status = b.tick > CLEAR_TICK ? 'win' : b.tick === CLEAR_TICK ? 'marginal' : 'lose';
    const mk = () => new THREE.MeshStandardMaterial({ color: 0x24170c, metalness: 0.85, roughness: 0.3, emissive: new THREE.Color(0.1, 0.06, 0.02), transparent: true, opacity: 1 });
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    const baseH = status === 'win' ? world.bar.yc : h;
    const base = new THREE.Mesh(geo, mk()); base.position.set(x, 0, 0); base.scale.set(b.amount * ws * 0.9, 0.0001, 0.9); base.visible = false; scene.add(base);
    let cap = null;
    if (status === 'win') { cap = new THREE.Mesh(geo, mk()); cap.position.set(x, baseH, 0); cap.scale.set(b.amount * ws * 0.9, 0.0001, 0.9); cap.visible = false; scene.add(cap); }
    return { ...b, rank, x, h, baseH, status, base, cap, orb: world.orbs[b.i] };
  });
  const lineM = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.05, 0.45), transparent: true, opacity: 1, fog: false });
  const supplyLine = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1, 0.03).translate(0, 0.5, 0), lineM);
  supplyLine.position.set(world.bar.supplyX, 0, 0.5); supplyLine.visible = false; scene.add(supplyLine);
  const clearM = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.12, 0.15), transparent: true, opacity: 1, fog: false });
  const clearLine = new THREE.Mesh(new THREE.BoxGeometry(1, 0.035, 1.6).translate(0.5, 0, 0), clearM);
  clearLine.position.set(left - 0.6, world.bar.yc, 0); clearLine.visible = false; scene.add(clearLine);
  const glowM = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 0.08, 0.1), transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  const clearGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 2.6).translate(0.5, 0, 0), glowM); clearGlow.rotation.x = -Math.PI / 2; clearLine.add(clearGlow);
  world.supplyLine = supplyLine; world.clearLine = clearLine;

  // refund particles
  const NP = 700, ppos = new Float32Array(NP * 3);
  const parts = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(ppos, 3)),
    new THREE.PointsMaterial({ color: new THREE.Color(1.0, 0.85, 0.65), size: 0.04, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  parts.frustumCulled = false; scene.add(parts); world.parts = parts; world.P = { n: NP, vel: new Float32Array(NP * 3), spawned: false };
  const NG = 500, gpos = new Float32Array(NG * 3);
  const drips = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(gpos, 3)),
    new THREE.PointsMaterial({ color: new THREE.Color(1.3, 0.85, 0.3), size: 0.05, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  drips.frustumCulled = false; scene.add(drips); world.drips = drips; world.G = { n: NG, vel: new Float32Array(NG * 3), spawned: false };

  // pool
  const poolM = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { uT: { value: 0 }, uR: { value: 0 }, uImp: { value: 999 }, uSeal: { value: 0 }, uMark: { value: null } },
    vertexShader: `varying vec3 vW; void main(){ vec4 wp=modelMatrix*vec4(position,1.); vW=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: `uniform float uT,uR,uImp,uSeal; uniform sampler2D uMark; varying vec3 vW;
      float hgt(vec2 p){ float r=length(p); float a=.018*sin(r*7.-uT*1.6)+.012*sin(p.x*3.1+uT*.9)*sin(p.y*2.7-uT*.7);
        float tt=uT-uImp; if(tt>0.){ a+=.11*sin(r*10.-tt*8.)*exp(-tt*.45)*exp(-pow(r-tt*1.25,2.)*1.2); } return a; }
      void main(){ vec2 p=vW.xz; float r=length(p); if(r>uR) discard;
        float e=.02; vec3 n=normalize(vec3(-(hgt(p+vec2(e,0))-hgt(p-vec2(e,0)))/(2.*e),1.,-(hgt(p+vec2(0,e))-hgt(p-vec2(0,e)))/(2.*e)));
        vec3 v=normalize(cameraPosition-vW); vec3 l=normalize(vec3(.3,1.,.4)); vec3 hv=normalize(l+v);
        float spec=pow(max(dot(n,hv),0.),70.); float fr=pow(1.-max(dot(n,v),0.),4.);
        vec3 base=mix(vec3(.10,.008,.014),vec3(.22,.03,.03),fr);
        vec3 col=base+vec3(1.6,1.1,.45)*spec+vec3(.45,.28,.1)*fr*.5;
        float ring=smoothstep(.05,0.,abs(r-uR+.12)); col+=vec3(1.3,.85,.32)*ring;
        vec2 mu=p/7.0+.5; vec4 m=texture2D(uMark,mu); col+=vec3(.75,.5,.18)*m.a*uSeal*(.35+.65*smoothstep(.0,.04,hgt(p)+.02));
        gl_FragColor=vec4(col,1.); }`,
  });
  const markC = await svgToCanvas(markSVG({ wax: 'rgba(0,0,0,0)', deep: 'rgba(0,0,0,0)', ink: '#fff', seed: 3 }), 1024, 1024, null, (g, img) => g.drawImage(img, 0, 0, 1024, 1024));
  poolM.uniforms.uMark.value = new THREE.CanvasTexture(markC);
  const pool = new THREE.Mesh(new THREE.CircleGeometry(5.6, 160), poolM);
  pool.rotation.x = -Math.PI / 2; pool.position.y = 0.012; scene.add(pool); world.pool = pool;

  // calm price ribbon
  const pts = [];
  for (let i = 0; i <= 40; i++) { const x = -6 + i * 0.3; pts.push(V(x, 0.9 + i * 0.045 + Math.sin(i * 0.9) * 0.06, -5.5)); }
  const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 240, 0.025, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.7, 0.7), fog: false }));
  tube.geometry.setDrawRange(0, 0); scene.add(tube); world.tube = tube;
}

// ───────── camera path ─────────
const CAM = [
  [0, [0, 1.3, 8.8], [0, 1, 0]],
  [2.0, [1.6, 1.7, 6.6], [0, 1.05, 0]],
  [4.4, [-1.8, 1.5, 6.4], [-0.4, 1, 0]],
  [6.2, [-4.2, 1.15, 4.9], [-2.0, 0.75, 1.1]],
  [8.0, [-3.4, 1.3, 5.4], [-1.3, 0.85, 0.6]],
  [10.0, [4.2, 2.6, 7.6], [0, 1.3, 0]],
  [12.2, [0.4, 4.6, 11.4], [0, 2.4, 0]],
  [15.6, [-1.4, 3.3, 8.6], [0, 2.0, 0]],
  [18.1, [0, 2.6, 7.2], [0, 2.0, 0]],
  [19.6, [0, 4.6, 11.8], [0, 3.4, 0]],
  [22.0, [0, 4.4, 12.4], [0, 3.4, 0]],
  [24.6, [0, 3.0, 12.8], [0, 2.3, 0]],
  [27.2, [1.0, 3.3, 11.8], [0, 2.2, 0]],
  [29.2, [0, 3.6, 12.2], [0, 1.8, 0]],
  [31.2, [0, 6.4, 10.2], [0, 0.6, 0]],
  [33.4, [2.6, 4.2, 8.0], [0, 0.4, 0]],
  [36.0, [0, 13.5, 1.2], [0, 0, 0]],
].map(([t, p, l]) => ({ t, p: V(...p), l: V(...l) }));
function hermite(keys, t, f) {
  let i = 0; while (i < keys.length - 2 && t > keys[i + 1].t) i++;
  const a = keys[i], b = keys[i + 1];
  const pa = keys[Math.max(0, i - 1)], pb = keys[Math.min(keys.length - 1, i + 2)];
  const h = b.t - a.t, u = clamp((t - a.t) / h);
  const m0 = f(b).clone().sub(f(pa)).multiplyScalar(h / Math.max(1e-6, b.t - pa.t));
  const m1 = f(pb).clone().sub(f(a)).multiplyScalar(h / Math.max(1e-6, pb.t - a.t));
  if (i === 0) m0.set(0, 0, 0);
  const u2 = u * u, u3 = u2 * u;
  return f(a).clone().multiplyScalar(2 * u3 - 3 * u2 + 1).add(m0.multiplyScalar(u3 - 2 * u2 + u)).add(f(b).clone().multiplyScalar(-2 * u3 + 3 * u2)).add(m1.multiplyScalar(u3 - u2));
}

// ───────── post ─────────
const composer = new EffectComposer(renderer);
composer.setPixelRatio(1); composer.setSize(W, H);
composer.addPass(new RenderPass(scene, camera));
const after = new AfterimagePass(0.8); composer.addPass(after);
const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.6, 0.5, 0.92); composer.addPass(bloom);
composer.addPass(new OutputPass());
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uSat: { value: 1 }, uFlash: { value: 0 }, uFrame: { value: 0 }, uVig: { value: 1 }, uTint: { value: new THREE.Color(1, 1, 1) }, uRes: { value: new THREE.Vector2(W, H) } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `#define GRAIN ${GRAIN}
  uniform sampler2D tDiffuse; uniform float uSat,uFlash,uFrame,uVig; uniform vec3 uTint; uniform vec2 uRes; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233))+uFrame*.618)*43758.5453); }
    void main(){ vec2 uv=vUv; vec2 d=uv-.5; float ab=.0018*length(d)*2.;
      vec3 c=vec3(texture2D(tDiffuse,uv+d*ab).r,texture2D(tDiffuse,uv).g,texture2D(tDiffuse,uv-d*ab).b);
      float l=dot(c,vec3(.299,.587,.114)); vec3 mono=vec3(l)*vec3(1.05,.98,.92);
      c=mix(mono,c,uSat)*uTint;
      c+=uFlash*vec3(1.,.95,.88);
      float v=smoothstep(1.05,.25,length(d*vec2(uRes.x/uRes.y,1.)*.9)); c*=mix(1.,v,uVig*.85);
      c+=(h(uv*uRes)-.5)*.045*float(GRAIN);
      gl_FragColor=vec4(c,1.); }`,
});
composer.addPass(grade);

// ───────── per-frame update ─────────
const tmp = new THREE.Object3D(), vA = V(0, 0, 0), vB = V(0, 0, 0);
const COIN_HOME = V(0, 1.05, 0);
function price(t) { // a pump-and-dump curve in [0,1]
  if (t < 1.8) return 0.08;
  if (t < 6.5) return 0.08 + 0.86 * Math.pow((t - 1.8) / 4.7, 2.2) + 0.03 * Math.sin(t * 9);
  return Math.max(0.03, 0.94 - 0.92 * eOut((t - 6.5) / 1.1) + 0.02 * Math.sin(t * 13));
}

function hit(p, t) {
  const u = world.ff.material.uniforms.uHits.value[world.hitIdx++ % 12];
  u.set(p.x, p.y, p.z, t);
}

function update(t, frame) {
  const { coin, coinMesh, bots, B, candles, human, frags, F } = world;
  const frozen = t >= 8 && t < 9.5;

  // ── coin ──
  if (t < 10.6) {
    coin.visible = t > 0.2;
    const sink = ss(9.5, 10.5, t);
    const born = eOut((t - 0.2) / 0.6);
    coin.position.set(0, COIN_HOME.y - sink * 2.2, 0);
    coin.scale.setScalar(Math.max(0.001, born));
    coinMesh.rotation.x = Math.PI / 2;
    if (!frozen) coin.rotation.y += DT * (t < 2 ? 0.9 : 2.4) * (t < 8 ? 1 : 0.3);
    coin.rotation.z = t > 2 && t < 8 ? Math.sin(t * 23) * 0.05 * ss(2, 3, t) : 0;
  } else if (t < 30.6) coin.visible = false;
  else {
    coin.visible = true;
    const u = eOut((t - 30.6) / 2.0);
    coin.position.set(0, lerp(7, 0.2, u) + (t > 32.6 ? Math.sin((t - 32.6) * 2.2) * 0.03 * Math.exp(-(t - 32.6) * 0.8) : 0), 0);
    coin.scale.setScalar(1);
    coinMesh.rotation.x = lerp(Math.PI / 2, 0, eInOut((t - 30.6) / 2.0));
    coin.rotation.y += DT * lerp(2.2, 0.15, u);
    coin.rotation.z = 0;
  }
  if (Math.abs(t - 0.25) < DT / 2) world.ring(t, COIN_HOME, new THREE.Color(2, 1.5, 0.7), 4, 1.2, 'z');

  // ── bots ──
  const bright = t < 9.5 ? 1 : lerp(1, 0, ss(9.5, 11, t));
  for (let i = 0; i < B.n; i++) {
    const o = i * 3;
    if (t < B.spawn[i]) { tmp.position.set(0, -50, 0); tmp.scale.setScalar(0); tmp.updateMatrix(); bots.setMatrixAt(i, tmp.matrix); continue; }
    if (frozen) continue;
    const px = B.pos[o], py = B.pos[o + 1], pz = B.pos[o + 2];
    let tx, ty, tz, k, maxV, damp = 1.4;
    if (t < 8) {
      if (B.att[i] && t > 5.85 && t < 6.75) {
        const a = B.w[i] * t * 2 + B.ph[i], rr = 0.42 * (1 - ss(5.9, 6.6, t)) + 0.12;
        tx = human.position.x + Math.cos(a) * rr; ty = human.position.y + Math.sin(a * 1.3) * rr; tz = human.position.z + Math.sin(a) * rr;
        k = 14; maxV = 17;
      } else {
        const a = B.w[i] * t + B.ph[i];
        let rr = B.r[i] * (1 + 0.22 * Math.sin(t * 3 + B.ph[i]));
        if (Math.sin(t * 1.7 + B.ph[i] * 3) > 0.94) rr *= 0.35;
        tx = Math.cos(a) * rr; tz = Math.sin(a) * rr; ty = COIN_HOME.y + B.y[i] * 0.55 + Math.cos(a) * B.tilt[i] * rr + Math.sin(a * 2 + B.ph[i]) * 0.25;
        k = 5.5; maxV = 11;
      }
      const d2 = (tx - px) ** 2 + (tz - pz) ** 2;
      if (d2 > 30) { maxV = 20; k = 3; }
    } else if (t < 18.2) {
      const a = B.w[i] * 0.16 * t + B.ph[i];
      const rr = 4.6 + B.r[i] * 0.95 + Math.sin(t * 0.8 + B.ph[i] * 2) * 0.5;
      tx = Math.cos(a) * rr; tz = Math.sin(a) * rr; ty = 0.9 + (B.y[i] + 1.2) * 0.9 + Math.sin(t * 0.7 + B.ph[i]) * 0.5;
      k = t < 11 ? 2.2 : 0.9; maxV = t < 11 ? 9 : 1.6 + Math.sin(i) * 0.4; damp = 0.8;
      // shock wave at 9.5 shoves them out
      if (Math.abs(t - 9.5) < DT / 2) { const l = Math.hypot(px, pz) || 1; B.vel[o] += (px / l) * 9; B.vel[o + 2] += (pz / l) * 9; }
      // blind: wobble at random, hit the field
      B.vel[o] += Math.sin(t * 2.3 + i) * 0.04; B.vel[o + 2] += Math.cos(t * 1.9 + i * 1.7) * 0.04;
      const hx = px, hy = py - 2, hz = pz, dist = Math.hypot(hx, hy, hz);
      if (t > 10.8 && dist < 3.1) {
        B.vel[o] += (hx / dist) * 2.2; B.vel[o + 1] += (hy / dist) * 2.2; B.vel[o + 2] += (hz / dist) * 2.2;
        if ((i + frame) % 7 === 0) hit(V(hx / dist * 3.05, 2 + hy / dist * 3.05, hz / dist * 3.05), t);
      }
      // occasionally a blind bot lunges at the vault
      if (t > 11.5 && Math.sin(t * 0.9 + i * 12.9898) > 0.995) { const l = Math.hypot(px, py - 2, pz) || 1; B.vel[o] -= (px / l) * 4; B.vel[o + 2] -= (pz / l) * 4; }
    } else {
      if (!B.blast) {
        B.blast = true;
        for (let j = 0; j < B.n; j++) { const jo = j * 3, l = Math.hypot(B.pos[jo], B.pos[jo + 1] - 2, B.pos[jo + 2]) || 1, s = 9 + ((j * 7919) % 100) / 10; B.vel[jo] = B.pos[jo] / l * s; B.vel[jo + 1] = (B.pos[jo + 1] - 2) / l * s + 2; B.vel[jo + 2] = B.pos[jo + 2] / l * s; }
      }
      tx = px + B.vel[o]; ty = py + B.vel[o + 1]; tz = pz + B.vel[o + 2]; k = 0; maxV = 30; damp = 0.9;
    }
    let vx = B.vel[o] + ((tx - px) * k - B.vel[o] * damp) * DT;
    let vy = B.vel[o + 1] + ((ty - py) * k - B.vel[o + 1] * damp) * DT;
    let vz = B.vel[o + 2] + ((tz - pz) * k - B.vel[o + 2] * damp) * DT;
    const sp = Math.hypot(vx, vy, vz);
    if (sp > maxV) { vx *= maxV / sp; vy *= maxV / sp; vz *= maxV / sp; }
    B.vel[o] = vx; B.vel[o + 1] = vy; B.vel[o + 2] = vz;
    B.pos[o] = px + vx * DT; B.pos[o + 1] = Math.max(0.15, py + vy * DT); B.pos[o + 2] = pz + vz * DT;
    tmp.position.set(B.pos[o], B.pos[o + 1], B.pos[o + 2]);
    if (sp > 0.05) tmp.lookAt(B.pos[o] + vx, B.pos[o + 1] + vy, B.pos[o + 2] + vz);
    const sc = (t < 18.2 ? 1 : 1 - ss(18.4, 19.6, t)) * (PORTRAIT ? 1.15 : 1);
    tmp.scale.setScalar(Math.max(0.0001, sc)); tmp.updateMatrix(); bots.setMatrixAt(i, tmp.matrix);
    const flick = 0.75 + 0.25 * Math.sin(t * 17 + i);
    const cb = bright * flick;
    // alive: acid cyan. blind: dead slate with a faint red "blindfold" tint
    const eyeB = i % 6 === 0 ? 2.6 : 1;
    bots.instanceColor.setXYZ(i, lerp(0.07, 0.05 * cb * eyeB, bright), lerp(0.065, 0.5 * cb * eyeB, bright), lerp(0.075, 0.62 * cb * eyeB, bright));
  }
  bots.instanceMatrix.needsUpdate = true; bots.instanceColor.needsUpdate = true;

  // ── candles ──
  const cFade = 1 - ss(9.5, 10.4, t);
  candles.visible = cFade > 0.001;
  for (let k = 0; k < world.NC; k++) {
    const t0 = 1.7 + k * 0.14, t1 = t0 + 0.14;
    const span = PORTRAIT ? 7 : 13;
    if (t < t0) { tmp.scale.setScalar(0); tmp.updateMatrix(); candles.setMatrixAt(k, tmp.matrix); continue; }
    const tc = frozen ? Math.min(Math.min(t, 8), t1) : Math.min(t > 8 ? 8 : t, t1);
    const o = price(t0), c = price(tc);
    const lo = Math.min(o, c), hi = Math.max(o, c) + 0.01;
    const y0 = 0.3 + lo * 5.2, y1 = 0.3 + hi * 5.2;
    tmp.position.set(-span / 2 + (k / (world.NC - 1)) * span, (y0 + y1) / 2, -5.5);
    tmp.rotation.set(0, 0, 0);
    tmp.scale.set(span / world.NC * 0.7, Math.max(0.03, (y1 - y0)) * cFade, 0.08);
    tmp.updateMatrix(); candles.setMatrixAt(k, tmp.matrix);
    const up = c >= o;
    candles.instanceColor.setXYZ(k, up ? 0.2 : 2.2, up ? 1.3 : 0.12, up ? 1.5 : 0.18);
  }
  candles.instanceMatrix.needsUpdate = true; candles.instanceColor.needsUpdate = true;

  // ── human ──
  const hv = t > 4.4 && t < 6.6;
  human.visible = hv;
  if (hv && !frozen) {
    const u = eOut((t - 4.4) / 1.8);
    human.position.set(lerp(-7.5, -2.3, u), lerp(0.55, 0.8, u) + Math.sin(t * 3) * 0.04, lerp(3.6, 1.3, u));
    if (t > 6.0) human.position.x += Math.sin(t * 60) * 0.03 * ss(6, 6.5, t);
  }
  warmLight.position.copy(human.position);
  warmLight.intensity = hv ? 4 : t >= 6.6 && t < 8 ? 6 * Math.exp(-(t - 6.6) * 3) : 0;
  if (!F.spawned && t >= 6.6) {
    F.spawned = true;
    for (let i = 0; i < F.n; i++) {
      const d = V(R() - 0.5, R() - 0.3, R() - 0.5).normalize().multiplyScalar(1.2 + R() * 3.4);
      F.pos.set([human.position.x, human.position.y, human.position.z], i * 3); F.vel.set([d.x, d.y, d.z], i * 3);
    }
    world.ring(t, human.position.clone(), new THREE.Color(2.4, 0.5, 0.3), 2.2, 0.8, 'z');
  }
  frags.visible = F.spawned && t < 10.6;
  if (frags.visible) {
    for (let i = 0; i < F.n; i++) {
      const o = i * 3;
      if (!frozen && t < 8) {
        F.vel[o + 1] -= 2.6 * DT; for (let j = 0; j < 3; j++) { F.vel[o + j] *= 0.985; F.pos[o + j] += F.vel[o + j] * DT; }
        if (F.pos[o + 1] < 0.03) { F.pos[o + 1] = 0.03; F.vel[o + 1] *= -0.3; }
      }
      tmp.position.set(F.pos[o], F.pos[o + 1], F.pos[o + 2]); tmp.rotation.set(i, t * (frozen ? 0 : 3) + i, 0);
      tmp.scale.setScalar(Math.max(0.0001, 1 - ss(9.5, 10.5, t))); tmp.updateMatrix(); frags.setMatrixAt(i, tmp.matrix);
    }
    frags.instanceMatrix.needsUpdate = true;
  }

  // ── rings ──
  for (const r of world.rings) {
    const u = (t - r.t0) / r.dur;
    r.m.visible = u >= 0 && u <= 1;
    if (r.m.visible) { r.m.scale.setScalar(0.05 + eOut(u) * r.maxS); r.m.material.opacity = (1 - u) * 0.9; }
  }

  // ── vault ──
  const { vault, panels, edgeM, shaft, dust, ff } = world;
  const rise = eOut((t - 10.0) / 1.5);
  vault.visible = t > 9.9 && t < 23.5;
  vault.position.y = lerp(-4.6, 0, rise) - ss(22, 23.4, t) * 0.5;
  let landPulse = 0;
  for (const o of world.orbs) landPulse += decay(t, o.tLand, 6) * 0.6;
  const count = pulse(t, 16.5, 0.08) + pulse(t, 17.3, 0.08) + pulse(t, 18.1, 0.08);
  const eI = (0.55 + landPulse * 0.6 + count * 0.8) * (t < 18.2 ? 1 : 1 + 1.2 * decay(t, 18.2, 2));
  edgeM.color.setRGB(1.5 * eI, 1.02 * eI, 0.42 * eI);
  const open = eOut((t - 18.2) / 0.9);
  panels.forEach(({ hinge, pane }, s) => {
    hinge.rotation.x = open * (Math.PI / 2 - 0.02) * (1 + 0.04 * Math.sin((t - 18.2) * 14) * decay(t, 18.6, 4));
    pane.material.opacity = 0.32 * (1 - ss(19.2, 20.2, t)); pane.visible = t < 20.2;
  });
  if (Math.abs(t - 10.0) < DT / 2) world.ring(t, V(0, 0.05, 0), new THREE.Color(1.2, 1.2, 1.3), 9, 1.4);
  const shaftI = ss(10.6, 11.6, t) * (t < 16.2 ? 1 : 1 + count * 0.6) * (1 - ss(19.5, 22.5, t)) + 3.5 * decay(t, 18.2, 2.2);
  shaft.material.uniforms.uI.value = shaftI; shaft.material.uniforms.uT.value = t; shaft.visible = shaftI > 0.001;
  dust.material.opacity = Math.min(1, shaftI) * 0.5;
  dust.rotation.y = t * 0.05;
  key.intensity = ss(10.6, 11.6, t) * 28 * (1 - ss(20, 23, t)) + count * 5;
  ff.visible = t > 10.6 && t < 18.3;
  ff.material.uniforms.uT.value = t; ff.material.uniforms.uA.value = ss(10.6, 11.6, t);

  // ── orbs ──
  const { orbs, shards, S } = world;
  const crack = t >= 18.2;
  redLight.intensity = ss(11, 13, t) * 3 * (1 - ss(18.2, 19, t));
  for (const o of orbs) {
    const tStart = o.tLand - o.fall;
    o.g.visible = !crack && t >= tStart;
    if (o.g.visible) {
      if (t < o.tLand) {
        const dt2 = o.tLand - t;
        o.g.position.set(o.land.x, o.land.y + 0.5 * o.g0 * dt2 * dt2, o.land.z);
        o.g.rotation.y += DT * 2;
      } else {
        const tt = t - o.tLand;
        o.g.position.set(o.land.x, o.land.y + Math.abs(Math.sin(tt * 14)) * 0.14 * Math.exp(-tt * 7), o.land.z);
        if (!o.landed) { o.landed = true; world.ring(t, V(o.land.x, o.land.y - 0.25, o.land.z), new THREE.Color(2.2, 1.6, 0.7), 0.9, 0.6); }
        // tension tremble before the reveal
        const tr = ss(16, 18.2, t) * 0.02;
        o.g.position.x += Math.sin(t * 50 + o.axis.x * 10) * tr; o.g.position.z += Math.cos(t * 47 + o.axis.y * 10) * tr;
      }
    }
    // crack
    const tc = t - 18.2;
    o.ht.visible = o.hb.visible = crack && tc < 1.6;
    if (o.ht.visible) {
      const s = 1 - ss(0.9, 1.6, tc);
      const off = o.axis.clone().multiplyScalar(tc * 2.4);
      o.ht.position.copy(o.land).add(off); o.ht.position.y -= 4 * tc * tc * 0.5;
      o.hb.position.copy(o.land).sub(off); o.hb.position.y -= 4 * tc * tc * 0.5;
      o.ht.quaternion.setFromUnitVectors(V(0, 1, 0), o.axis); o.hb.quaternion.copy(o.ht.quaternion);
      o.ht.rotateX(tc * 3); o.hb.rotateX(-tc * 3);
      o.ht.scale.setScalar(Math.max(0.001, s)); o.hb.scale.setScalar(Math.max(0.001, s));
    }
    // core
    o.core.visible = crack && t < 24.9;
    o.label.visible = crack && t < 27.4;
  }
  if (crack && !S.spawned) {
    S.spawned = true;
    for (let i = 0; i < S.n; i++) {
      const o = orbs[Math.floor(i / 10)];
      const d = V(R() - 0.5, R() - 0.2, R() - 0.5).normalize().multiplyScalar(2.5 + R() * 4);
      S.pos.set([o.land.x, o.land.y, o.land.z], i * 3); S.vel.set([d.x, d.y, d.z], i * 3); S.rot.set([R() * 6, R() * 6, R() * 6], i * 3);
    }
    world.ring(t, V(0, 1, 0), new THREE.Color(3, 2.1, 0.9), 12, 1.6);
    world.ring(t, V(0, 2, 0), new THREE.Color(3, 2.1, 0.9), 8, 1.2, 'z');
  }
  shards.visible = S.spawned && t < 20.2;
  if (shards.visible) {
    for (let i = 0; i < S.n; i++) {
      const o = i * 3;
      S.vel[o + 1] -= 9 * DT;
      for (let j = 0; j < 3; j++) { S.vel[o + j] *= 0.99; S.pos[o + j] += S.vel[o + j] * DT; }
      if (S.pos[o + 1] < 0.05) { S.pos[o + 1] = 0.05; S.vel[o + 1] *= -0.25; S.vel[o] *= 0.6; S.vel[o + 2] *= 0.6; }
      tmp.position.set(S.pos[o], S.pos[o + 1], S.pos[o + 2]); tmp.rotation.set(S.rot[o] + t * 5, S.rot[o + 1] + t * 4, S.rot[o + 2]);
      tmp.scale.setScalar(Math.max(0.0001, 1 - ss(19.2, 20.1, t))); tmp.updateMatrix(); shards.setMatrixAt(i, tmp.matrix);
    }
    shards.instanceMatrix.needsUpdate = true;
  }

  // ── cores → curve ──
  const { bars, bar, supplyLine, clearLine } = world;
  for (const b of bars) {
    const o = b.orb;
    if (!crack) continue;
    const stag = b.rank * 0.035;
    const top = V(b.x, b.h + 0.16, 0);
    // cloud position with bob
    const cp = o.cloud.clone(); cp.y += Math.sin(t * 1.3 + b.rank) * 0.08;
    const uC = eOut((t - 18.25) / 1.6);
    const pCloud = o.land.clone().lerp(cp, uC);
    const uB = eInOut((t - 22.0 - stag) / 1.5);
    const p = pCloud.lerp(top, uB);
    const grow = eOut((t - 22.7 - stag) / 0.9);
    p.y = Math.max(p.y, uB > 0.98 ? b.h * grow + 0.16 : p.y);
    o.core.position.copy(p);
    const pop = clamp((t - 18.2) / 0.25);
    o.core.scale.setScalar(Math.max(0.001, (pop < 1 ? pop * 1.25 : 1) * (1 - ss(24.2, 24.8, t))));
    o.core.rotation.set(t * 1.1 + b.rank, t * 0.9, 0);
    o.label.position.copy(p).add(V(0, 0.34 - 0.1 * ss(23.5, 24.5, t), 0));
    const ls = lerp(1, 0.62, ss(23.5, 24.5, t));
    o.label.scale.set(0.62 * ls, 0.23 * ls, 1);
    o.label.material.opacity = ss(18.7, 19.3, t) * (1 - ss(26.8, 27.3, t)) * (b.status === 'lose' ? lerp(1, 0.35, ss(25.8, 26.6, t)) : 1);
    // bars
    b.base.visible = t > 22.6 && t < 30.8;
    const bh = b.h * grow;
    if (b.base.visible) {
      const melt = ss(29.0, 30.6, t);
      const sink = b.status === 'lose' ? ss(27.0, 28.4, t) : 0;
      if (b.cap) {
        b.base.scale.y = Math.max(0.0001, Math.min(bh, b.baseH) * (1 - melt));
        b.cap.visible = bh > b.baseH && t < 28.6;
        b.cap.scale.y = Math.max(0.0001, bh - b.baseH);
        const lift = eInOut((t - 27.0 - b.rank * 0.03) / 1.4);
        b.cap.position.y = b.baseH + lift * 2.6;
        b.cap.material.opacity = 1 - Math.sqrt(lift);
        b.cap.scale.x = b.amount * bar.ws * 0.9 * (1 - lift * 0.6);
      } else b.base.scale.y = Math.max(0.0001, bh * (1 - sink) * (1 - melt));
      b.base.position.x = lerp(b.x, b.x * 0.15, melt);
      b.base.scale.x = b.amount * bar.ws * 0.9 * (1 - melt * 0.7);
      b.base.material.opacity = b.status === 'lose' ? 1 - sink * 0.8 : 1;
      // colour: neutral → winners gold, losers ash
      const w = ss(25.8, 26.8, t);
      const glow = 0.4 + 0.3 * pulse(t, 25.8 + b.rank * 0.02, 0.15);
      const target = b.status === 'win' ? [0.62, 0.4, 0.12] : b.status === 'marginal' ? [0.36, 0.22, 0.06] : [0.01, 0.008, 0.01];
      for (const m of [b.base.material, b.cap?.material].filter(Boolean)) {
        m.emissive.setRGB(lerp(0.2 * glow, target[0], w), lerp(0.13 * glow, target[1], w), lerp(0.04 * glow, target[2], w));
        if (b.status === 'lose') m.color.setRGB(lerp(0.14, 0.03, w), lerp(0.09, 0.03, w), lerp(0.05, 0.035, w));
      }
      if (b.cap && t > 27) { const lf = clamp((t - 27.0 - b.rank * 0.03) / 1.4); b.cap.material.emissive.setRGB(lerp(0.62, 1.1, lf), lerp(0.4, 0.95, lf), lerp(0.12, 0.75, lf)); }
    }
  }
  supplyLine.visible = t > 24.6 && t < 29.8;
  supplyLine.scale.y = 5.6 * eOut((t - 24.6) / 0.7);
  supplyLine.material.opacity = 1 - ss(29, 29.8, t);
  clearLine.visible = t > 25.0 && t < 29.8;
  clearLine.scale.x = Math.max(0.0001, (bar.SPAN + 1.2) * eInOut((t - 25.0) / 0.8));
  clearLine.material.opacity = 1 - ss(29, 29.8, t);
  clearLine.children[0].material.opacity = 0.25 * (1 - ss(29, 29.8, t)) * (1 + 2 * pulse(t, 25.8, 0.3));

  // refund particles
  const { parts, P, drips, G } = world;
  if (!P.spawned && t >= 27.0) {
    P.spawned = true;
    const pa = parts.geometry.attributes.position.array;
    const src = bars.filter((b) => b.cap || b.status === 'lose');
    for (let i = 0; i < P.n; i++) {
      const b = src[i % src.length];
      const y0 = b.cap ? b.baseH + R() * (b.h - b.baseH) : R() * b.h;
      pa.set([b.x + (R() - 0.5) * b.amount * bar.ws * 0.9, y0, (R() - 0.5) * 0.9], i * 3);
      P.vel.set([(R() - 0.5) * 0.6, 1.2 + R() * 2.2, (R() - 0.5) * 0.6 + 0.6], i * 3);
    }
  }
  parts.visible = P.spawned && t < 29.6;
  if (parts.visible) {
    const pa = parts.geometry.attributes.position.array;
    for (let i = 0; i < P.n * 3; i++) pa[i] += P.vel[i] * DT;
    parts.geometry.attributes.position.needsUpdate = true;
    parts.material.opacity = ss(27.0, 27.3, t) * (1 - ss(28.6, 29.5, t));
  }
  if (!G.spawned && t >= 29.0) {
    G.spawned = true;
    const ga = drips.geometry.attributes.position.array;
    const src = bars.filter((b) => b.status !== 'lose');
    for (let i = 0; i < G.n; i++) {
      const b = src[i % src.length];
      ga.set([b.x + (R() - 0.5) * 0.3, R() * bar.yc, (R() - 0.5) * 0.6], i * 3);
      G.vel.set([-b.x * (0.5 + R() * 0.5), -0.5 - R(), (R() - 0.5) * 0.4], i * 3);
    }
  }
  drips.visible = G.spawned && t < 31.5;
  if (drips.visible) {
    const ga = drips.geometry.attributes.position.array;
    for (let i = 0; i < G.n; i++) { const o = i * 3; ga[o] += G.vel[o] * DT; ga[o + 1] = Math.max(0.02, ga[o + 1] + G.vel[o + 1] * DT); ga[o + 2] += G.vel[o + 2] * DT; }
    drips.geometry.attributes.position.needsUpdate = true;
    drips.material.opacity = ss(29.0, 29.3, t) * (1 - ss(30.6, 31.4, t));
  }

  // ── pool / launch ──
  const { pool, tube } = world;
  pool.visible = t > 29.2;
  const pu = pool.material.uniforms;
  pu.uT.value = t; pu.uR.value = 5.6 * eOut((t - 29.3) / 1.6);
  if (t >= 32.6 && pu.uImp.value > 900) { pu.uImp.value = 32.6; world.ring(t, V(0, 0.05, 0), new THREE.Color(2.6, 1.8, 0.7), 5, 2.2); }
  pu.uSeal.value = ss(33.6, 35.4, t);
  grid.material.opacity = 0.18 * (1 - ss(29, 30.5, t)) * ss(0, 1, t);
  const tubeU = ss(33.0, 35.6, t);
  tube.visible = tubeU > 0;
  tube.geometry.setDrawRange(0, Math.floor(tube.geometry.index.count * tubeU / 6) * 6);

  // ── lights ──
  cyanLight.intensity = t < 8 ? ss(1.5, 2.5, t) * (8 + 4 * Math.sin(t * 31)) : t < 9.5 ? 8 : 8 * (1 - ss(9.5, 10.5, t));
  fill.intensity = 0.6 + ss(22, 23, t) * 0.8 * (1 - ss(29.5, 31, t)) + ss(30, 32, t) * 0.4;

  // ── camera ──
  let cp = hermite(CAM, t, (k) => k.p), cl = hermite(CAM, t, (k) => k.l);
  if (PORTRAIT) cp = cl.clone().add(cp.clone().sub(cl).multiplyScalar(1.12));
  const shake = ss(2, 3, t) * (1 - ss(7.7, 8, t)) * 0.05 + decay(t, 18.2, 3) * 0.12 + decay(t, 6.6, 4) * 0.08;
  cp.x += Math.sin(t * 37.1) * shake; cp.y += Math.sin(t * 29.3 + 1) * shake;
  camera.position.copy(cp); camera.lookAt(cl);

  // ── post ──
  const trails = t > 1.6 && t < 8;
  after.enabled = trails;
  after.uniforms.damp.value = 0.72;
  bloom.strength = 0.55 + (t < 8 ? 0.15 * ss(2, 3, t) : 0) + 0.7 * decay(t, 18.2, 2.2) + count * 0.12 + 0.3 * decay(t, 8, 3);
  bloom.radius = 0.5;
  grade.uniforms.uSat.value = t < 8 ? 1 : t < 9.5 ? 0.05 : ss(9.6, 11.2, t);
  grade.uniforms.uFlash.value = 0.7 * decay(t, 8, 8) + 0.85 * decay(t, 18.2, 6) + count * 0.03;
  grade.uniforms.uFrame.value = frame;
  renderer.toneMappingExposure = 1.0 + 0.15 * decay(t, 18.2, 2);
}

// ───────── driver ─────────
let simFrame = -1;
async function frame(i) {
  while (simFrame < i) { simFrame++; update(simFrame * DT, simFrame); }
  composer.render();
  return true;
}
function grab(q = 0.92) { return renderer.domElement.toDataURL('image/jpeg', q); }

await build();
window.FILM = { frame, grab, DURATION, FPS, ready: true, clearPrice: CLEAR_PRICE };
if (q.has('play')) {
  let start = performance.now();
  const loop = () => { const t = (performance.now() - start) / 1000; frame(Math.floor(t * FPS) % (DURATION * FPS)); requestAnimationFrame(loop); };
  loop();
}
