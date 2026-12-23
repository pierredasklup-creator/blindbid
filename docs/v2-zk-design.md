# BLINDBID v2: zero-knowledge sealed bids

**Status:** design, not implemented. v1 (commit–reveal) is what the program in `/program` does today.

## 1. What v1 leaves on the table

v1 hides bids with a hash commitment and a fixed-size deposit. It works, but it has three known weaknesses:

| Weakness | Why it exists in v1 | How bad |
|---|---|---|
| **Free option.** A bidder can commit several bids and reveal only the ones that look good after watching the others reveal. | Revealing is voluntary. | Bounded by the 10% forfeit on every hidden bid, but not zero. |
| **Reveal step.** Bidders must come back and send a second transaction. | The program can't open a hash. | It's friction, and people who forget lose 10%. |
| **Leaky metadata.** The number of bids and each deposit bucket are public. | Deposits are plain SOL transfers. | Mild: buckets give an upper bound only. |

v2 removes the first two completely and shrinks the third.

## 2. The idea in one paragraph

Each bid is **encrypted** to a public key whose secret is split among independent **guardians**. With each bid comes a **zero-knowledge proof** that the encrypted bid follows the rules (price on the grid, amount in range, deposit covers it) without showing any number. When the window closes, the guardians jointly decrypt **only the total demand at each price level**, never the individual bids. The program computes the single clearing price from that total, exactly as v1 does. Each bidder then proves privately how many tokens they're owed. Nobody, the guardians included, ever learns an individual bid unless a threshold of guardians colludes.

## 3. Building blocks

| Piece | Choice | Why |
|---|---|---|
| Curve | BN254 (alt_bn128) | Solana has native syscalls for BN254 addition, scalar multiplication and pairing, so proofs verify on chain cheaply. |
| Encryption | Exponential ElGamal on BN254 G1 | Additively homomorphic: ciphertexts can be summed without decrypting them. |
| Proofs | Groth16 (Circom or Noir to R1CS) | Smallest proofs, cheapest on-chain verification (about 200k compute units with the alt_bn128 syscalls). Needs a per-circuit trusted setup (multi-party ceremony). |
| Hash in circuits | Poseidon | Solana has a Poseidon syscall, and it's cheap inside circuits. |
| Guardians | t-of-n committee (e.g. 5 of 7), Pedersen distributed key generation | No single party ever holds the decryption key. |
| Shielded deposits (v2.1) | Sapling-style notes: commitments in a Merkle tree, spends revealed only as nullifiers | Hides deposit sizes, as Zcash's shielded pool does. |

## 4. The bid

A launch has 64 price levels (`MAX_TICKS`, same as v1). A bid at level `k` for amount `a` is encoded as a **one-hot vector**:

```
v = (0, 0, …, a, …, 0)        a at position k, 0 elsewhere
C_i = ElGamal_PK(v_i)         i = 0..63
```

The bidder posts `C = (C_0..C_63)` and a proof `π_bid` that:

1. every `C_i` is a well-formed encryption of `v_i` under the committee key `PK`;
2. exactly one `v_i` is non-zero, and `0 < v_k ≤ supply` (range proof);
3. `price(k) · a ≤ deposit`, where `deposit` is the bucket paid (v2.0) or the value of a shielded note the bidder spends (v2.1, with a Merkle membership proof and a nullifier);
4. the bid is bound to this launch and this bidder (both are public inputs), so it can't be replayed.

**Size.** 64 ciphertexts × 2 G1 points ≈ 4 KB. That's over Solana's 1,232-byte transaction limit, so the bid is uploaded in chunks into a bid account and sealed by a final transaction that carries the proof. That transaction checks the proof against a Poseidon hash of the stored ciphertexts. A cheaper variant uses 16 coarse levels followed by a second, finer round, at the cost of extra latency.

## 5. Closing the auction

1. **Homomorphic sum.** Anyone can crank `aggregate`, which adds the ciphertexts level by level on chain: `D_i = Σ_bids C_i`. ElGamal addition is a point addition (cheap syscall). After this, `D_i` encrypts the total demand at level `i`.
2. **Threshold decryption.** Each guardian posts a decryption share of each `D_i` with a Chaum–Pedersen proof that the share is correct. The program verifies these and combines `t` shares.
3. **Small discrete log.** Exponential ElGamal yields `g^{demand_i}`. Demand is counted in lots (e.g. 1 lot = 10⁻³ of supply), so totals stay below 2⁴⁰ and a baby-step giant-step table recovers them quickly off chain. Anyone can do this; the program just checks `g^{claimed} == decrypted point`.
4. **Clearing.** The program runs the existing `math::clear` on the decrypted demand book. Same code, same tests as v1.

What becomes public: the **aggregate demand curve** (needed so anyone can verify the price) and the number of bids. Individual bids stay hidden forever.

## 6. Settlement without revealing

Each bidder submits `π_settle`, proving in zero knowledge that:

- they know the plaintext `(k, a)` of their own ciphertext `C` (they made it);
- their fill is `a` if `k > clearing_tick`, `⌊a · fill / demand⌋` if `k = clearing_tick`, else `0`;
- payment = `clearing_price · fill`, and refund = `deposit − payment`.

The program pays out tokens and the refund. The fill amount itself becomes public on transfer in v2.0. v2.1 pays into a shielded note so even that stays private.

**No forfeits.** There's no reveal step to skip: the guardians decrypt everything at once. The free-option attack disappears, and so does the 10% penalty. If a bidder never claims, their payout sits in their account; nothing is lost.

## 7. Failure modes and answers

| Risk | Answer |
|---|---|
| Guardians collude (≥ t) and peek early | Independent guardians with staked $BLIND bonds, slashed on proof of early decryption. Optional extra layer: timelock encryption to a public randomness beacon (drand), so ciphertexts can't be opened before the close even by a colluding committee. That needs BLS12-381 verification on Solana, which isn't available as a syscall today. |
| Guardians go offline | If decryption isn't complete by a deadline, the launch fails and everyone is refunded in full. No funds can get stuck. |
| Bad proof system bug | Two independent circuit audits; a public trusted-setup ceremony; v1 stays available as a fallback mode per launch. |
| Compute limits | Proof verification ≈ 200k CU per bid; aggregation is 64 point additions per bid, cranked in batches; decryption-share checks are spread over several transactions. |
| Front-running the aggregate | Aggregation happens only after the window closes, and the sum is order-independent. |

## 8. Phasing

| Phase | Ships | Privacy gained |
|---|---|---|
| v1 (now) | Commit–reveal, fixed deposit buckets, 10% forfeit | Bids hidden during the window |
| v2.0 | Encrypted one-hot bids, Groth16 validity proofs, guardian threshold decryption of aggregates only | Bids hidden forever, no reveal step, no forfeits |
| v2.1 | Shielded deposit notes (Sapling-style), shielded payouts | Deposit sizes and fills hidden too |

## 9. Why not just use a fully private chain?

Because the launch, its pool and its holders live on Solana. v2 brings Zcash-style privacy to the one moment that needs it, the price-discovery window, without moving the token anywhere else. THE FOG, our sister project, maps Zcash's shielded pool; v2.1's notes are deliberately compatible in spirit (commitment tree plus nullifiers), so the two can share tooling and audits.
