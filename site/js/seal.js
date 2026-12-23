// BLINDBID visual identity: the blindfolded-eye wax seal, plus generated
// per-launch seals. Pure functions that return SVG strings, so the site,
// the film renderer and any tooling can share them.

export const PAL = {
  velvet: '#0b0608',
  wax: '#b3121f',
  waxDeep: '#5c0a12',
  waxHi: '#e8433a',
  gold: '#d9b26f',
  goldHi: '#f4dca2',
  bone: '#efe6d8',
  acid: '#4df3ff',
};

// tiny seeded RNG (mulberry32) + string hash
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashStr(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Irregular wax blob outline around (cx,cy). */
function blob(cx, cy, r, rand, lobes = 11, wobble = 0.07) {
  const n = 96, pts = [];
  const ph = Array.from({ length: 4 }, () => rand() * Math.PI * 2);
  const amp = [wobble, wobble * 0.55, wobble * 0.35, wobble * 0.2];
  const fr = [lobes, lobes * 2 + 1, 5, 3];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    let k = 1;
    for (let j = 0; j < 4; j++) k += amp[j] * Math.sin(a * fr[j] + ph[j]);
    pts.push([cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k]);
  }
  // smooth closed path through points (Catmull-Rom → cubic Bézier)
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d + 'Z';
}

/** The eye with a blindfold: the core of the mark. Drawn in a 200×200 box. */
function eye(ink, band, knot = true) {
  return `
  <path d="M30 100 Q100 30 170 100 Q100 170 30 100Z" fill="none" stroke="${ink}" stroke-width="9" stroke-linejoin="round"/>
  <path d="M62 72 L54 58 M100 60 L100 44 M138 72 L146 58" stroke="${ink}" stroke-width="7" stroke-linecap="round"/>
  <circle cx="100" cy="100" r="22" fill="${ink}"/>
  <g transform="rotate(-8 100 100)">
    <rect x="18" y="90" width="164" height="21" rx="2" fill="${band}"/>
    <rect x="18" y="90" width="164" height="21" rx="2" fill="none" stroke="${ink}" stroke-width="2.5"/>
    ${knot ? `<path d="M182 94 L199 84 L194 100.5 L199 117 L182 107Z" fill="${band}" stroke="${ink}" stroke-width="2.5" stroke-linejoin="round"/>` : ''}
  </g>`;
}

/** Primary mark: a wax seal with the blindfolded eye. */
export function markSVG({ size = 200, wax = PAL.wax, deep = PAL.waxDeep, ink = PAL.goldHi, seed = 7, title = 'BLINDBID' } = {}) {
  const r = rng(seed);
  const gid = 'g' + seed + Math.floor(r() * 1e6);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="${size}" height="${size}" role="img" aria-label="${title}">
  <defs>
    <radialGradient id="${gid}" cx="38%" cy="32%" r="75%">
      <stop offset="0" stop-color="${PAL.waxHi}"/><stop offset=".45" stop-color="${wax}"/><stop offset="1" stop-color="${deep}"/>
    </radialGradient>
  </defs>
  <path d="${blob(100, 100, 92, r, 9, 0.05)}" fill="url(#${gid})"/>
  <circle cx="100" cy="100" r="76" fill="none" stroke="${deep}" stroke-width="5" opacity=".75"/>
  <circle cx="100" cy="100" r="70" fill="none" stroke="${ink}" stroke-width="1.6" opacity=".55"/>
  <g transform="translate(100 100) scale(.78) translate(-100 -100)">${eye(ink, deep)}</g>
</svg>`;
}

/** Flat one-colour glyph for small sizes (nav, favicon). */
export function glyphSVG({ size = 32, ink = 'currentColor', band = 'var(--bg, #0b0608)' } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="${size}" height="${size}" aria-hidden="true">
  <circle cx="100" cy="100" r="94" fill="${ink}"/>
  <g transform="translate(100 100) scale(.8) translate(-100 -100)">${eye(band, ink, false)}</g>
</svg>`;
}

const HUES = [
  ['#b3121f', '#5c0a12', '#e8433a'], // vermilion wax
  ['#7a0f2b', '#3a0614', '#c23a5c'], // claret
  ['#1d1a1f', '#050405', '#4a4450'], // black wax
  ['#8a5a12', '#3e2706', '#d39a3b'], // amber shellac
  ['#203c35', '#0a1714', '#3f7a6b'], // bottle green
  ['#2b2350', '#100c22', '#5a4fa0'], // royal ink
];

/**
 * A generated seal for each launch: wax colour, edge, guilloche rosette and
 * monogram all come from a hash of the launch name, so every launch gets a
 * unique, stable artwork.
 */
export function launchSealSVG(name, ticker, { size = 220, status = '' } = {}) {
  const h = hashStr(name + '|' + ticker);
  const r = rng(h);
  const [wax, deep, hi] = HUES[h % HUES.length];
  const gold = PAL.goldHi;
  const id = 's' + h.toString(36);
  // guilloche rosette: r(θ) = R + a sin(kθ) — layered
  const k = 5 + Math.floor(r() * 9), k2 = 3 + Math.floor(r() * 7);
  let ros = '';
  for (let L = 0; L < 3; L++) {
    const R = 44 - L * 9, a = 5 + r() * 6, ph = r() * 6.28;
    let d = '';
    for (let i = 0; i <= 360; i++) {
      const t = (i / 360) * Math.PI * 2;
      const rr = R + a * Math.sin(k * t + ph) + 2.5 * Math.sin(k2 * t);
      d += (i ? 'L' : 'M') + (100 + Math.cos(t) * rr).toFixed(1) + ' ' + (100 + Math.sin(t) * rr).toFixed(1);
    }
    ros += `<path d="${d}Z" fill="none" stroke="${gold}" stroke-width="${(0.9 - L * 0.2).toFixed(2)}" opacity="${(0.55 - L * 0.12).toFixed(2)}"/>`;
  }
  const ring = `${ticker} · SEALED · ${ticker} · BID BLIND · `;
  const mono = ticker.replace('$', '').slice(0, 3);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="${size}" height="${size}" role="img" aria-label="Seal for ${name}">
  <defs>
    <radialGradient id="${id}g" cx="36%" cy="30%" r="80%"><stop offset="0" stop-color="${hi}"/><stop offset=".5" stop-color="${wax}"/><stop offset="1" stop-color="${deep}"/></radialGradient>
    <path id="${id}c" d="M100 100 m-68 0 a68 68 0 1 1 136 0 a68 68 0 1 1 -136 0"/>
  </defs>
  <path d="${blob(100, 100, 94, r, 7 + Math.floor(r() * 6), 0.06 + r() * 0.03)}" fill="url(#${id}g)"/>
  <circle cx="100" cy="100" r="78" fill="none" stroke="${deep}" stroke-width="6" opacity=".7"/>
  <circle cx="100" cy="100" r="58" fill="none" stroke="${gold}" stroke-width=".8" opacity=".6"/>
  <text font-family="'JetBrains Mono',monospace" font-size="9.5" letter-spacing="1.6" fill="${gold}" opacity=".8"><textPath href="#${id}c">${ring.repeat(2)}</textPath></text>
  ${ros}
  <text x="100" y="${mono.length > 2 ? 113 : 116}" text-anchor="middle" font-family="'Bodoni Moda',serif" font-weight="800" font-style="italic" font-size="${mono.length > 2 ? 36 : 44}" fill="${gold}">${mono}</text>
  ${status ? `<text x="100" y="146" text-anchor="middle" font-family="'Hanken Grotesk',sans-serif" font-weight="700" font-size="9" letter-spacing="2" fill="${gold}" opacity=".85">${status}</text>` : ''}
</svg>`;
}
