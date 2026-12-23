import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  sha256, hex, commitmentHash, clear, fillFor, settle, cost, priceToTick, tickPrice,
  bucketFor, BUCKETS, MAX_TICKS, Auction,
} from '../blindbid.js';

const D = 6, ONE = 1_000_000n;
const book = (entries) => { const x = Array(MAX_TICKS).fill(0n); for (const [t, a] of entries) x[t] += a; return x; };
const key = (n) => { const k = new Uint8Array(32); k.fill(n); return k; };

// Shared vector: also asserted in program/programs/blindbid/tests/flow.rs
export const VECTOR = {
  launch: key(1), bidder: key(2), price: 1_500n, amount: 25n * ONE, salt: key(7),
};

test('sha256 matches node:crypto on many inputs', () => {
  for (let n = 0; n < 300; n++) {
    const d = randomBytes(n);
    assert.equal(hex(sha256(d)), createHash('sha256').update(d).digest('hex'));
  }
});

test('commitment hash = sha256(domain|launch|bidder|price|amount|salt)', () => {
  const { launch, bidder, price, amount, salt } = VECTOR;
  const buf = Buffer.alloc(8); const buf2 = Buffer.alloc(8);
  buf.writeBigUInt64LE(price); buf2.writeBigUInt64LE(amount);
  const ref = createHash('sha256').update(Buffer.concat([Buffer.from('blindbid:v1'), launch, bidder, buf, buf2, salt])).digest('hex');
  assert.equal(hex(commitmentHash(launch, bidder, price, amount, salt)), ref);
  // print for the Rust cross-check
  assert.equal(ref.length, 64);
});

test('changing any field changes the commitment', () => {
  const { launch, bidder, price, amount, salt } = VECTOR;
  const h = hex(commitmentHash(launch, bidder, price, amount, salt));
  assert.notEqual(hex(commitmentHash(key(9), bidder, price, amount, salt)), h);
  assert.notEqual(hex(commitmentHash(launch, key(9), price, amount, salt)), h);
  assert.notEqual(hex(commitmentHash(launch, bidder, price + 1n, amount, salt)), h);
  assert.notEqual(hex(commitmentHash(launch, bidder, price, amount + 1n, salt)), h);
  assert.notEqual(hex(commitmentHash(launch, bidder, price, amount, key(8))), h);
});

test('price grid', () => {
  assert.equal(priceToTick(100, 10, 100), 0);
  assert.equal(priceToTick(100, 10, 730), 63);
  assert.equal(priceToTick(100, 10, 740), -1);
  assert.equal(priceToTick(100, 10, 105), -1);
  assert.equal(priceToTick(100, 10, 90), -1);
  assert.equal(tickPrice(100, 10, 5), 150n);
});

test('buckets hide the bid: many different bids share one deposit', () => {
  assert.equal(bucketFor(1n), 0);
  assert.equal(bucketFor(BUCKETS[0]), 0);
  assert.equal(bucketFor(BUCKETS[0] + 1n), 1);
  assert.equal(bucketFor(10n ** 30n), -1);
  // every bid costing 1.0–5.0 SOL lands in the same 5 SOL bucket
  const seen = new Set();
  for (let sol = 1.01; sol <= 5; sol += 0.37) seen.add(bucketFor(BigInt(Math.round(sol * 1e9))));
  assert.deepEqual([...seen], [3]);
});

test('oversubscribed: clears at the marginal bid, winners pay one price', () => {
  const c = clear(book([[10, 60n * ONE], [8, 30n * ONE], [5, 50n * ONE]]), 100n * ONE, 1000n, 100n, D);
  assert.equal(c.outcome, 'cleared');
  assert.equal(c.clearingTick, 5);
  assert.equal(c.clearingPrice, 1500n);
  assert.equal(fillFor(c, 10, 60n * ONE), 60n * ONE);
  assert.equal(fillFor(c, 8, 30n * ONE), 30n * ONE);
  assert.equal(fillFor(c, 5, 50n * ONE), 10n * ONE);
  assert.equal(fillFor(c, 4, 50n * ONE), 0n);
  const hi = settle(c, BUCKETS[0], { tick: 10, amount: 60n * ONE }, D, 1000);
  assert.equal(hi.payment, cost(1500n, 60n * ONE, D)); // pays 1500, not its own 2000
});

test('ties at the clearing price are pro rata, never first-come', () => {
  const c = clear(book([[9, 70n * ONE], [4, 10n * ONE], [4, 20n * ONE], [4, 30n * ONE]]), 100n * ONE, 1000n, 100n, D);
  assert.equal(fillFor(c, 4, 10n * ONE), 5n * ONE);
  assert.equal(fillFor(c, 4, 20n * ONE), 10n * ONE);
  assert.equal(fillFor(c, 4, 30n * ONE), 15n * ONE);
});

test('undersubscribed: everyone filled at the lowest valid bid', () => {
  const c = clear(book([[7, 20n * ONE], [3, 30n * ONE]]), 100n * ONE, 1000n, 100n, D);
  assert.equal(c.clearingTick, 3);
  assert.equal(c.sold, 50n * ONE);
  assert.equal(fillFor(c, 7, 20n * ONE), 20n * ONE);
});

test('no valid bids → failed', () => {
  assert.equal(clear(book([]), 100n * ONE, 1000n, 100n, D).outcome, 'failed');
});

test('minimum raise not met → failed, full refunds, no forfeits for revealed bids', () => {
  const c = clear(book([[0, 10n * ONE]]), 100n * ONE, 1000n, 100n, D, 50_000n);
  assert.equal(c.outcome, 'failed');
  assert.deepEqual(settle(c, 5n, { tick: 0, amount: 10n * ONE }, D, 2000), { tokens: 0n, payment: 0n, refund: 5n, forfeit: 0n });
});

test('unrevealed commitment forfeits its share, even if the auction failed', () => {
  const c = clear(book([[1, ONE]]), ONE, 1000n, 100n, D);
  assert.deepEqual(settle(c, 1_000_000_000n, null, D, 1000), { tokens: 0n, payment: 0n, refund: 900_000_000n, forfeit: 100_000_000n });
  const f = clear(book([]), ONE, 1000n, 100n, D);
  assert.equal(settle(f, 1000n, null, D, 1000).forfeit, 100n);
});

test('sybil: splitting one bid into many wallets gains nothing', () => {
  const c1 = clear(book([[9, 90n * ONE], [4, 30n * ONE], [4, 30n * ONE]]), 100n * ONE, 1000n, 100n, D);
  const c2 = clear(book([[9, 90n * ONE], [4, 10n * ONE], [4, 10n * ONE], [4, 10n * ONE], [4, 30n * ONE]]), 100n * ONE, 1000n, 100n, D);
  assert.equal(c1.clearingPrice, c2.clearingPrice);
  assert.ok(3n * fillFor(c2, 4, 10n * ONE) <= fillFor(c1, 4, 30n * ONE));
});

test('bid timing is irrelevant: any order of the same bids gives the same result', () => {
  const bids = [[12, 7n * ONE], [3, 40n * ONE], [12, 9n * ONE], [30, 2n * ONE], [3, 1n * ONE], [8, 55n * ONE]];
  const ref = clear(book(bids), 80n * ONE, 1000n, 100n, D);
  for (let i = 0; i < 50; i++) {
    const shuffled = [...bids].sort(() => Math.random() - 0.5);
    assert.deepEqual(clear(book(shuffled), 80n * ONE, 1000n, 100n, D), ref);
  }
});

test('property: never oversells; dust ≤ 1 base unit per bid; payments ≤ deposits', () => {
  let s = 0x9e3779b9;
  const rnd = (m) => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % m; };
  for (let i = 0; i < 3000; i++) {
    const bids = Array.from({ length: rnd(40) + 1 }, () => [rnd(MAX_TICKS), BigInt(rnd(50_000_000) + 1)]);
    const supply = BigInt(rnd(300_000_000) + 1);
    const c = clear(book(bids), supply, 1000n, 37n, D);
    const filled = bids.reduce((a, [t, x]) => a + fillFor(c, t, x), 0n);
    assert.ok(filled <= supply);
    assert.ok(c.sold - filled <= BigInt(bids.length));
    for (const [t, x] of bids) {
      const st = settle(c, BUCKETS[6], { tick: t, amount: x }, D, 1000);
      assert.equal(st.payment + st.refund, BUCKETS[6]);
    }
  }
});

// ───────────── full commit → reveal → settle flow ─────────────
function mkAuction(over = {}) {
  return new Auction({ id: key(1), supply: 100n * ONE, lpTokens: 20n * ONE, minPrice: 10_000_000n, tickSize: 1_000_000n,
    decimals: D, softCap: 0n, forfeitBps: 1000, lpBps: 2000, feeBps: 200, commitEnd: 100, revealEnd: 200, ...over });
}
function bid(a, who, index, price, amount, bucket) {
  const salt = randomBytes(32);
  a.commit(10, key(who), index, commitmentHash(a.id, key(who), price, amount, salt), bucket);
  return { who, index, price, amount, salt };
}

test('end to end: commit, reveal, finalize, settle, finish — money is conserved', () => {
  const a = mkAuction();
  const bs = [
    bid(a, 10, 0, 20_000_000n, 40n * ONE, 2), // 0.02 SOL/token * 40 = 0.8 SOL → 1 SOL bucket
    bid(a, 11, 0, 15_000_000n, 50n * ONE, 2), // 0.75 SOL
    bid(a, 12, 0, 15_000_000n, 30n * ONE, 1), // 0.45 SOL
    bid(a, 13, 0, 12_000_000n, 60n * ONE, 2), // loses
  ];
  const ghost = bid(a, 14, 0, 30_000_000n, 10n * ONE, 1); // never reveals
  for (const x of bs) a.reveal(150, key(x.who), x.index, x.price, x.amount, x.salt);
  const r = a.finalize(200);
  assert.equal(r.clearingPrice, 15_000_000n);
  a.settleAll();
  const get = (w) => a.commitments.get(a.key(key(w), 0)).settled;
  assert.equal(get(10).tokens, 40n * ONE);
  assert.equal(get(10).payment, 600_000_000n); // 40 * 0.015
  assert.equal(get(11).tokens, 37_500_000n); // 60 left for 80 demanded at the tick: 50 * 60/80
  assert.equal(get(12).tokens, 22_500_000n);
  assert.equal(get(13).tokens, 0n);
  assert.equal(get(13).refund, BUCKETS[2]);
  assert.equal(get(14).forfeit, BUCKETS[1] / 10n);
  const f = a.finish();
  const deposits = [...a.commitments.values()].reduce((s, c) => s + c.deposit, 0n);
  const refunds = [...a.commitments.values()].reduce((s, c) => s + c.settled.refund, 0n);
  assert.equal(f.collected + f.forfeited + refunds, deposits);
  assert.equal(f.fee + f.lpSol + f.toCreator, f.collected);
  assert.equal(f.distributed + f.unsold, 100n * ONE);
  assert.equal(f.lpTokens, 20n * ONE);
  assert.equal(f.poolPrice, 15_000_000n);
  void ghost;
});

test('phases are enforced', () => {
  const a = mkAuction();
  const x = bid(a, 1, 0, 10_000_000n, ONE, 0);
  assert.throws(() => a.commit(100, key(2), 0, new Uint8Array(32), 0), /WrongPhase/);
  assert.throws(() => a.reveal(99, key(1), 0, x.price, x.amount, x.salt), /WrongPhase/);
  assert.throws(() => a.finalize(150), /WrongPhase/);
  a.reveal(150, key(1), 0, x.price, x.amount, x.salt);
  assert.throws(() => a.reveal(150, key(1), 0, x.price, x.amount, x.salt), /AlreadyRevealed/);
  assert.throws(() => a.reveal(200, key(1), 0, x.price, x.amount, x.salt), /WrongPhase/);
  assert.throws(() => a.finish(), /UnsettledBids|WrongPhase/);
});

test('a reveal that does not match the commitment is rejected', () => {
  const a = mkAuction();
  const x = bid(a, 1, 0, 10_000_000n, ONE, 0);
  assert.throws(() => a.reveal(150, key(1), 0, x.price + 1_000_000n, x.amount, x.salt), /HashMismatch/);
  assert.throws(() => a.reveal(150, key(1), 0, x.price, x.amount, randomBytes(32)), /HashMismatch/);
});

test('invalid revealed bids (off-grid, under min, over deposit) forfeit like no-shows', () => {
  const a = mkAuction();
  const off = bid(a, 1, 0, 10_500_000n, ONE, 0);
  const low = bid(a, 2, 0, 5_000_000n, ONE, 0);
  const rich = bid(a, 3, 0, 50_000_000n, 100n * ONE, 0); // 5 SOL bid in a 0.1 SOL bucket
  for (const x of [off, low, rich]) a.reveal(150, key(x.who), 0, x.price, x.amount, x.salt);
  a.finalize(200); a.settleAll();
  for (const w of [1, 2, 3]) {
    const s = a.commitments.get(a.key(key(w), 0)).settled;
    assert.equal(s.forfeit, BUCKETS[0] / 10n);
  }
  assert.equal(a.state, 'failed');
});

test('soft cap missed: everyone who revealed is refunded in full, project gets its tokens back', () => {
  const a = mkAuction({ softCap: 100n * 1_000_000_000n });
  const x = bid(a, 1, 0, 10_000_000n, ONE, 0);
  a.reveal(150, key(1), 0, x.price, x.amount, x.salt);
  assert.equal(a.finalize(200).outcome, 'failed');
  a.settleAll();
  assert.equal(a.commitments.get(a.key(key(1), 0)).settled.refund, BUCKETS[0]);
  const f = a.finish();
  assert.equal(f.unsold, 120n * ONE);
  assert.equal(f.collected, 0n);
});

test('one wallet can place several sealed bids', () => {
  const a = mkAuction();
  const p = bid(a, 1, 0, 20_000_000n, 10n * ONE, 1);
  const q = bid(a, 1, 1, 11_000_000n, 30n * ONE, 1);
  assert.throws(() => a.commit(10, key(1), 1, new Uint8Array(32), 0), /AlreadyCommitted/);
  for (const x of [p, q]) a.reveal(150, key(1), x.index, x.price, x.amount, x.salt);
  const r = a.finalize(200);
  assert.equal(r.clearingPrice, 11_000_000n); // undersubscribed, lowest valid bid
});
