// BLINDBID engine: uniform-price clearing + commit-reveal.
//
// Runs unchanged in the browser (the live auction room uses it) and in Node
// (the tests). It mirrors program/programs/blindbid/src/math.rs and the
// program's commitment hash byte-for-byte. All money math uses BigInt.

export const MAX_TICKS = 64;
export const LAMPORTS = 1_000_000_000n;
/** Fixed deposit sizes in lamports: 0.1, 0.5, 1, 5, 10, 50, 100 SOL. */
export const BUCKETS = [100_000_000n, 500_000_000n, 1_000_000_000n, 5_000_000_000n,
  10_000_000_000n, 50_000_000_000n, 100_000_000_000n];
export const BPS = 10_000n;

const b = (x) => BigInt(x);

// ───────────── sha256 (small, dependency-free, synchronous) ─────────────
const K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);

export function sha256(data) {
  const l = data.length, bitLen = l * 8;
  const n = ((l + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(n); m.set(data); m[l] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(n - 4, bitLen >>> 0); dv.setUint32(n - 8, Math.floor(bitLen / 2 ** 32));
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const W = new Uint32Array(64);
  const r = (x, s) => (x >>> s) | (x << (32 - s));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = r(W[i-15],7) ^ r(W[i-15],18) ^ (W[i-15] >>> 3);
      const s1 = r(W[i-2],17) ^ r(W[i-2],19) ^ (W[i-2] >>> 10);
      W[i] = (W[i-16] + s0 + W[i-7] + s1) | 0;
    }
    let [a, bb, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e,6) ^ r(e,11) ^ r(e,25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const t2 = ((r(a,2) ^ r(a,13) ^ r(a,22)) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    H[0]+=a; H[1]+=bb; H[2]+=c; H[3]+=d; H[4]+=e; H[5]+=f; H[6]+=g; H[7]+=h;
  }
  const out = new Uint8Array(32); const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
  return out;
}

export const hex = (u8) => [...u8].map((x) => x.toString(16).padStart(2, '0')).join('');
const u64le = (v) => { const o = new Uint8Array(8); new DataView(o.buffer).setBigUint64(0, b(v), true); return o; };
const concat = (...parts) => { const o = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
const DOMAIN = new TextEncoder().encode('blindbid:v1');

/** sha256("blindbid:v1" | launch(32) | bidder(32) | price u64le | amount u64le | salt(32)) */
export function commitmentHash(launch, bidder, price, amount, salt) {
  if (launch.length !== 32 || bidder.length !== 32 || salt.length !== 32) throw new Error('32-byte inputs required');
  return sha256(concat(DOMAIN, launch, bidder, u64le(price), u64le(amount), salt));
}

export function randomSalt() {
  const s = new Uint8Array(32);
  globalThis.crypto.getRandomValues(s);
  return s;
}

/** Smallest bucket index that covers `cost` lamports, or -1. */
export function bucketFor(costLamports) {
  return BUCKETS.findIndex((x) => x >= b(costLamports));
}

// ───────────── price grid and cost ─────────────
export function cost(price, amount, decimals) {
  return (b(price) * b(amount)) / 10n ** b(decimals);
}
export const tickPrice = (minPrice, tickSize, t) => b(minPrice) + b(tickSize) * b(t);
export function priceToTick(minPrice, tickSize, price) {
  price = b(price); minPrice = b(minPrice); tickSize = b(tickSize);
  if (price < minPrice || tickSize === 0n) return -1;
  const off = price - minPrice;
  if (off % tickSize !== 0n) return -1;
  const t = off / tickSize;
  return t >= b(MAX_TICKS) ? -1 : Number(t);
}

// ───────────── clearing ─────────────
/**
 * Uniform-price clearing over an aggregated demand book (`demand[t]` BigInt).
 * Identical rules to math.rs::clear.
 */
export function clear(demand, supply, minPrice, tickSize, decimals, softCap = 0n) {
  supply = b(supply); softCap = b(softCap);
  const failed = { outcome: 'failed', clearingTick: 0, clearingPrice: 0n, marginalFill: 0n, marginalDemand: 0n, sold: 0n };
  if (supply === 0n) return failed;
  let cum = 0n, lowest = -1;
  for (let t = MAX_TICKS - 1; t >= 0; t--) {
    const d = b(demand[t] || 0n);
    if (d === 0n) continue;
    lowest = t;
    if (cum + d >= supply) {
      const price = tickPrice(minPrice, tickSize, t);
      if (cost(price, supply, decimals) < softCap) return failed;
      return { outcome: 'cleared', clearingTick: t, clearingPrice: price, marginalFill: supply - cum, marginalDemand: d, sold: supply };
    }
    cum += d;
  }
  if (lowest < 0) return failed;
  const price = tickPrice(minPrice, tickSize, lowest);
  if (cost(price, cum, decimals) < softCap) return failed;
  const d = b(demand[lowest]);
  return { outcome: 'cleared', clearingTick: lowest, clearingPrice: price, marginalFill: d, marginalDemand: d, sold: cum };
}

export function fillFor(c, tick, amount) {
  amount = b(amount);
  if (c.outcome !== 'cleared') return 0n;
  if (tick > c.clearingTick) return amount;
  if (tick === c.clearingTick) return c.marginalDemand === 0n ? 0n : (amount * c.marginalFill) / c.marginalDemand;
  return 0n;
}

export function settle(c, deposit, reveal, decimals, forfeitBps) {
  deposit = b(deposit);
  if (!reveal) {
    const forfeit = (deposit * b(forfeitBps)) / BPS;
    return { tokens: 0n, payment: 0n, refund: deposit - forfeit, forfeit };
  }
  if (c.outcome !== 'cleared') return { tokens: 0n, payment: 0n, refund: deposit, forfeit: 0n };
  const tokens = fillFor(c, reveal.tick, reveal.amount);
  let payment = cost(c.clearingPrice, tokens, decimals);
  if (payment > deposit) payment = deposit;
  return { tokens, payment, refund: deposit - payment, forfeit: 0n };
}

// ───────────── a whole auction, end to end ─────────────
/**
 * An in-memory launch that follows the exact on-chain state machine:
 * commit → reveal → finalize → settle → finish. Used by the tests and by the
 * site's live auction room.
 */
export class Auction {
  constructor(p) {
    this.id = p.id ?? new Uint8Array(32);
    this.supply = b(p.supply);
    this.lpTokens = b(p.lpTokens ?? 0n);
    this.minPrice = b(p.minPrice);
    this.tickSize = b(p.tickSize);
    this.decimals = p.decimals ?? 6;
    this.softCap = b(p.softCap ?? 0n);
    this.forfeitBps = b(p.forfeitBps ?? 1000);
    this.lpBps = b(p.lpBps ?? 2000);
    this.feeBps = b(p.feeBps ?? 200);
    this.commitEnd = p.commitEnd; this.revealEnd = p.revealEnd;
    this.state = 'open';
    this.commitments = new Map(); // key -> commitment
    this.demand = Array.from({ length: MAX_TICKS }, () => 0n);
  }
  key(bidder, index) { return hex(bidder) + ':' + index; }

  commit(now, bidder, index, hash, bucket) {
    if (this.state !== 'open' || now >= this.commitEnd) throw new Error('WrongPhase');
    if (!(bucket >= 0 && bucket < BUCKETS.length)) throw new Error('BadBucket');
    const k = this.key(bidder, index);
    if (this.commitments.has(k)) throw new Error('AlreadyCommitted');
    const c = { bidder, index, hash: hex(hash), deposit: BUCKETS[bucket], revealed: false, valid: false, price: 0n, amount: 0n, tick: -1, settled: null };
    this.commitments.set(k, c);
    return c;
  }

  reveal(now, bidder, index, price, amount, salt) {
    if (this.state !== 'open' || now < this.commitEnd || now >= this.revealEnd) throw new Error('WrongPhase');
    const c = this.commitments.get(this.key(bidder, index));
    if (!c) throw new Error('NoCommitment');
    if (c.revealed) throw new Error('AlreadyRevealed');
    if (hex(commitmentHash(this.id, bidder, price, amount, salt)) !== c.hash) throw new Error('HashMismatch');
    c.revealed = true; c.price = b(price); c.amount = b(amount);
    const t = priceToTick(this.minPrice, this.tickSize, price);
    const afford = cost(price, amount, this.decimals) <= c.deposit;
    if (t >= 0 && afford && c.amount > 0n && c.amount <= this.supply) {
      c.valid = true; c.tick = t; this.demand[t] += c.amount;
    }
    return c;
  }

  finalize(now) {
    if (this.state !== 'open' || now < this.revealEnd) throw new Error('WrongPhase');
    this.result = clear(this.demand, this.supply, this.minPrice, this.tickSize, this.decimals, this.softCap);
    this.state = this.result.outcome;
    return this.result;
  }

  settleAll() {
    if (this.state !== 'cleared' && this.state !== 'failed') throw new Error('WrongPhase');
    const out = [];
    for (const c of this.commitments.values()) {
      if (c.settled) continue;
      c.settled = settle(this.result, c.deposit, c.revealed && c.valid ? { tick: c.tick, amount: c.amount } : null, this.decimals, this.forfeitBps);
      out.push(c);
    }
    return out;
  }

  finish() {
    for (const c of this.commitments.values()) if (!c.settled) throw new Error('UnsettledBids');
    const all = [...this.commitments.values()].map((c) => c.settled);
    const collected = all.reduce((s, x) => s + x.payment, 0n);
    const distributed = all.reduce((s, x) => s + x.tokens, 0n);
    const forfeited = all.reduce((s, x) => s + x.forfeit, 0n);
    const cleared = this.state === 'cleared';
    const fee = cleared ? (collected * this.feeBps) / BPS : 0n;
    const lpSol = cleared ? (collected * this.lpBps) / BPS : 0n;
    const lpTok = cleared ? this.lpTokens : 0n;
    this.state = 'finished';
    return { collected, distributed, forfeited, fee, lpSol, lpTokens: lpTok, toCreator: collected - fee - lpSol,
      unsold: this.supply - distributed + (this.lpTokens - lpTok), poolPrice: cleared ? this.result.clearingPrice : 0n };
  }
}
