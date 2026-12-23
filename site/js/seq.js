// Frame-sequence film player for phones.
// Scrubbing a <video> by scroll forces a seek per frame, which phones (iOS
// above all) can't keep up with. Here the film is 540 small WebP stills:
// they download in an order that makes the whole film scrubbable early
// (opening first, then coarse-to-fine), are kept compressed in memory
// (~8 MB), and only frames near the playhead are decoded, into a small cache.
export function seqPlayer(canvas, { base, count, fps, poster }) {
  const N = count, blobs = new Array(N), asked = new Uint8Array(N);
  const cache = new Map(); // frame -> ImageBitmap | HTMLImageElement
  const decoding = new Set();
  const ctx = canvas.getContext('2d', { alpha: false });
  let want = 0, shown = -1, dir = 1, active = 0, alive = true, posterImg = null;
  const src = (i) => `${base}${String(i).padStart(3, '0')}.webp`;

  // download order: opening second, then every 16th frame, 8th, 4th, 2nd, all
  const order = [], queued = new Uint8Array(N);
  const push = (i) => { if (i >= 0 && i < N && !queued[i]) { queued[i] = 1; order.push(i); } };
  for (let i = 0; i < Math.min(N, 30); i++) push(i);
  for (const step of [16, 8, 4, 2, 1]) for (let i = 0; i < N; i += step) push(i);
  let q = 0;

  function nextToFetch() {
    // frames just ahead of the playhead jump the queue
    for (let k = 0; k < 10; k++) { const i = want + k * dir; if (i >= 0 && i < N && !asked[i]) return i; }
    while (q < order.length && asked[order[q]]) q++;
    return q < order.length ? order[q] : -1;
  }
  function pump() {
    while (alive && active < 6) {
      const i = nextToFetch(); if (i < 0) return;
      asked[i] = 1; active++;
      fetch(src(i)).then((r) => (r.ok ? r.blob() : null)).catch(() => null).then((b) => {
        active--;
        if (b) blobs[i] = b; else asked[i] = 0; // failed: allow a retry later
        if (b && Math.abs(i - want) < 4) render();
        if (b) pump(); else setTimeout(pump, 1500);
      });
    }
  }

  const decode = (b) => (window.createImageBitmap ? createImageBitmap(b) : new Promise((res, rej) => {
    const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(b);
  }));
  function ensure(i) {
    if (i < 0 || i >= N || cache.has(i) || decoding.has(i) || !blobs[i]) return;
    decoding.add(i);
    decode(blobs[i]).then((bm) => {
      decoding.delete(i); if (!alive) return;
      cache.set(i, bm);
      // keep at most 36 decoded frames, dropping the ones furthest from the playhead
      if (cache.size > 36) {
        const far = [...cache.keys()].sort((a, b) => Math.abs(b - want) - Math.abs(a - want));
        for (const k of far.slice(0, cache.size - 36)) { const x = cache.get(k); if (x.close) x.close(); cache.delete(k); if (k === shown) shown = -3; }
      }
      render();
    }).catch(() => decoding.delete(i));
  }
  function nearestLoaded() {
    for (let d = 0; d < N; d++) {
      const a = want - d, b = want + d;
      if (a >= 0 && blobs[a]) return a;
      if (b < N && blobs[b]) return b;
    }
    return -1;
  }
  // the canvas is the frames' own size; CSS (object-fit: cover) scales it on the GPU,
  // so each frame is a plain 1:1 copy
  function draw(img) {
    if (canvas.width !== img.width || canvas.height !== img.height) { canvas.width = img.width; canvas.height = img.height; }
    ctx.drawImage(img, 0, 0);
  }
  function render() {
    if (!alive) return;
    const best = nearestLoaded();
    if (best >= 0) {
      ensure(best);
      // decode a few frames ahead in the direction of travel
      for (let k = 1; k <= 4; k++) ensure(best + k * dir);
    }
    // draw the closest decoded frame available right now
    let pick = -1, pd = 1e9;
    for (const k of cache.keys()) { const d = Math.abs(k - want); if (d < pd) { pd = d; pick = k; } }
    if (pick >= 0) { if (pick !== shown) { draw(cache.get(pick)); shown = pick; } }
    else if (posterImg && posterImg.complete && posterImg.naturalWidth && shown === -1) { ctx.drawImage(posterImg, 0, 0, canvas.width, canvas.height); shown = -2; }
  }
  if (poster) { posterImg = new Image(); posterImg.onload = () => render(); posterImg.src = poster; }
  canvas.width = 540; canvas.height = 960;
  render(); pump();

  return {
    set(t) {
      const f = Math.max(0, Math.min(N - 1, Math.round(t * fps)));
      if (f === want) return;
      dir = f >= want ? 1 : -1; want = f; render(); pump();
    },
    destroy() {
      alive = false;
      for (const x of cache.values()) if (x.close) x.close();
      cache.clear();
    },
  };
}
