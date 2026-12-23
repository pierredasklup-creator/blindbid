// Synthesised sound design: no audio files, all WebAudio. Off by default.
let ctx = null, master = null, on = false, drone = null;

function ensure() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
function noiseBuf(sec = 1) {
  const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }

export const sfx = {
  get on() { return on; },
  set(v) {
    on = v;
    if (on) { ensure(); startDrone(); } else stopDrone();
  },
  // wax seal stamp: a low thump, a soft squash of noise, a tiny click
  stamp() {
    if (!on || !ensure()) return; const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    env(g, t, 0.004, 0.9, 0.26); o.connect(g).connect(master); o.start(t); o.stop(t + 0.35);
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(0.3);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    const ng = ctx.createGain(); env(ng, t, 0.002, 0.35, 0.12);
    n.connect(f).connect(ng).connect(master); n.start(t);
    const c = ctx.createOscillator(), cg = ctx.createGain(); c.type = 'square'; c.frequency.value = 2400;
    env(cg, t + 0.01, 0.001, 0.05, 0.02); c.connect(cg).connect(master); c.start(t); c.stop(t + 0.06);
  },
  // a sealed orb landing in the vault: glassy tick
  drop(pitch = 1) {
    if (!on || !ensure()) return; const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(880 * pitch, t); o.frequency.exponentialRampToValueAtTime(660 * pitch, t + 0.25);
    env(g, t, 0.003, 0.12, 0.35); o.connect(g).connect(master); o.start(t); o.stop(t + 0.45);
  },
  tick(final = false) {
    if (!on || !ensure()) return; const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = final ? 1320 : 990;
    env(g, t, 0.002, 0.18, 0.12); o.connect(g).connect(master); o.start(t); o.stop(t + 0.2);
  },
  // the vault opens: a rising noise sweep into a warm major chord
  vault() {
    if (!on || !ensure()) return; const t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(1.6);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2; f.frequency.setValueAtTime(200, t); f.frequency.exponentialRampToValueAtTime(5000, t + 0.9);
    const ng = ctx.createGain(); env(ng, t, 0.6, 0.35, 0.9);
    n.connect(f).connect(ng).connect(master); n.start(t);
    [261.6, 329.6, 392, 523.3, 659.3].forEach((hz, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = i % 2 ? 'sine' : 'triangle'; o.frequency.value = hz;
      env(g, t + 0.75, 0.04, 0.1, 2.6); o.connect(g).connect(master); o.start(t + 0.7); o.stop(t + 3.6);
    });
    const b = ctx.createOscillator(), bg = ctx.createGain(); b.type = 'sine'; b.frequency.setValueAtTime(90, t + 0.75); b.frequency.exponentialRampToValueAtTime(40, t + 1.6);
    env(bg, t + 0.75, 0.005, 0.8, 0.9); b.connect(bg).connect(master); b.start(t + 0.7); b.stop(t + 2);
  },
  hover() {
    if (!on || !ensure()) return; const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.value = 1760;
    env(g, t, 0.002, 0.025, 0.05); o.connect(g).connect(master); o.start(t); o.stop(t + 0.08);
  },
};

function startDrone() {
  if (drone || !ctx) return;
  const g = ctx.createGain(); g.gain.value = 0; g.connect(master);
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420; f.connect(g);
  const oscs = [55, 82.4, 110.1, 164.8].map((hz, i) => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz; o.detune.value = (i - 1.5) * 7; o.connect(f); o.start(); return o; });
  const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 160; lfo.connect(lg).connect(f.frequency); lfo.start();
  g.gain.linearRampToValueAtTime(0.035, ctx.currentTime + 2.5);
  drone = { g, oscs, lfo };
}
function stopDrone() {
  if (!drone) return; const d = drone; drone = null;
  d.g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.6);
  setTimeout(() => { d.oscs.forEach((o) => o.stop()); d.lfo.stop(); }, 800);
}
