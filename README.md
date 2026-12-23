# BLINDBID

**Bid blind. Pay fair.**

A Solana launchpad where everyone bids in secret, so no bot can see the bids and jump in front of them, and then everyone pays the same fair price.

---

## What it is, in plain English

When a new token launches on Solana today, bots buy it in the first second, push the price up, and sell it to normal people at the top. They can do that because every order is visible before it executes, and because being first gets you a cheaper price.

BLINDBID removes both advantages:

1. **Sealed bids.** During a bid window (say, 1 hour) everyone submits a bid: the highest price they'd pay, and how many tokens they want. The bid is sealed: only a fingerprint of it goes on chain, plus a deposit in one of a few fixed sizes, so the deposit doesn't give the bid away either. Bots can't see anything to front-run.
2. **One fair price.** When the window closes, all bids open at once. They're lined up from highest to lowest price, and the tokens go to the highest bids until they run out. The price where they run out is the **clearing price**, and **every winner pays that same price**, even those who bid more. The difference is refunded. Being first is worth nothing.
3. **Calm launch.** A share of the money raised, plus tokens set aside for it, seeds the trading pool at the clearing price, so trading opens where the auction ended.

Everything (the price, every allocation, every refund) is computed by the program on chain and can be checked by anyone.

---

## What's in this folder

| Folder | What it is | Status |
|---|---|---|
| `site/` | The website: scroll film, live auction room, explainers, tokenomics, FAQ | Working demo. Published as an artifact. |
| `site/media/` | The film chapters (MP4 + WebM, desktop + phone), posters, **`trailer.mp4`** (45 s, with sound) | Rendered |
| `engine/` | The auction engine in JavaScript: clearing price, commit–reveal hashing, a full auction state machine. The site uses this exact code. | 20 tests passing |
| `program/` | The Solana program (Rust, Anchor 0.31): launches, sealed commitments, reveals, clearing, settlement, refunds, forfeits, pool seeding | 13 unit + 4 end-to-end tests passing |
| `film/` | How the film is made: a three.js scene rendered frame by frame in headless Chrome, encoded with ffmpeg | Reproducible |
| `trailer/` | Title cards + the cut + a synthesized score | Reproducible |
| `docs/v2-zk-design.md` | Version 2: zero-knowledge bids (encrypted, with proofs and threshold decryption) | Written design |

---

## Demo vs real

| | In this demo | In a real launch |
|---|---|---|
| Wallet | Simulated (25 SOL of pretend money) | Phantom / Backpack / Solflare via Solana wallet adapter |
| Other bidders | Simulated, 46–61 per round | Real people |
| Bid window | 45 seconds | 1 hour to 3 days, set by the project |
| Commitment hash | **Real** sha256, same bytes as the program | Same |
| Clearing price, refunds, forfeits | **Real** engine, same rules as the program | Computed on chain |
| Launches on the Launches page | Made-up samples | Real listings |
| $BLIND token | Proposed design only | Not created |
| Program | Tested, **not audited, not deployed** | Audited, then devnet, then mainnet |

---

## See it

The published artifact link is in the chat. To run it yourself:

```bash
node tools/serve.mjs site 8765     # a tiny server that supports video seeking
# open http://localhost:8765
```

(Any static host works: Vercel, Netlify, S3. The server just has to support HTTP range requests, which they all do.)

## Run the tests

```bash
npm test                                   # JS engine: 20 tests
cd program && cargo test -p blindbid       # Rust: 13 math tests + 4 end-to-end program tests
```

---

## How the rules handle the hard cases

| Case | What happens |
|---|---|
| Someone commits but never reveals | They lose 10% of the deposit (it goes to stakers) and get 90% back. This stops "place 10 fake bids, reveal the one you like." |
| A revealed bid breaks the rules (off the price grid, under the minimum, more than the deposit covers) | Treated exactly like a no-show, so it isn't a free way out. |
| Not enough money comes in (minimum raise missed) | The launch fails. Every revealed bid is refunded in full; the project gets its tokens back. |
| Fewer bids than tokens | Every valid bid is filled at the lowest valid bid's price, still one price. Unsold tokens go back to the project. |
| Ties at the clearing price | Bids exactly at the price share what's left in proportion to their size. Arrival time is irrelevant. |
| One person bidding from 1,000 wallets | No gain: same price for everyone, and the share at the line is proportional, so splitting changes nothing. (Tested in both test suites.) |
| The project wants the money early | It can't. `finish` refuses until every single bid has been settled. |

---

## How to launch for real: the path

1. **Freeze the rules.** Fee %, forfeit %, bucket sizes, price grid. These are constants in `program/.../math.rs` and `lib.rs`.
2. **Get two independent audits** of the program, and fix what they find.
3. **Build to Solana bytecode.** Install the Solana CLI and Anchor 0.31, run `anchor build`. (This couldn't run in our build machine; see below.)
4. **Deploy to devnet.** Run public test launches with real wallets and fake tokens. Build the keeper ("crank") that calls `finalize`, `settle` and `finish` automatically, and an auto-reveal service users can opt into.
5. **Wire the website to wallets.** Replace the simulated wallet in `site/js/room.js` with wallet adapter calls to the program. The hashing code is already identical.
6. **Legal review** in your launch jurisdictions. Keep the age and region gate. Get advice on whether listing fees or $BLIND need registration anywhere.
7. **Mainnet beta** with a cap on raise sizes, then lift caps as trust builds.
8. **v1.1:** staking tiers, guaranteed allocations, and opening the pool on an AMM automatically (today the program parks pool SOL and tokens in a verifiable `PoolSeed` account).
9. **v2:** zero-knowledge bids (`docs/v2-zk-design.md`).

### Honest risks

- **Token risk.** Most new tokens lose most of their value. A fair launch price doesn't make a good investment. It only means nobody front-ran you.
- **Smart-contract risk.** Unaudited code can have bugs that lose money. Don't deploy to mainnet without audits.
- **v1 privacy limits.** The number of bids and deposit sizes are public. A bidder can still choose not to reveal (at a 10% cost). v2 fixes both.
- **Liveness.** People who forget to reveal lose 10%. An opt-in auto-reveal service helps, but users must trust it with their secret.
- **Regulation.** Token sales are regulated or restricted in many places (including the US and UK). That's why the demo gate exists.
- **$BLIND.** Fee-sharing tokens can be treated as securities in some jurisdictions. Get advice before launching it.

---

## Checklist

- [x] Uniform-price clearing engine (JS) with tests: oversubscribed, exact cover, undersubscribed, ties, soft cap, sybil, ordering, 3,000-case property test
- [x] Commit–reveal with fixed deposit buckets, hash matching byte-for-byte between JS and Rust (tested)
- [x] Anchor program: config, create launch, commit, reveal, finalize, settle, finish (fee, pool seed, proceeds, unsold), with end-to-end tests
- [x] Edge cases: no-shows forfeit, invalid reveals forfeit, minimum raise missed refunds all, settle-twice blocked, early finish blocked
- [x] Website: scroll film, live auction room, launches, fair-price explainer, bots vs BLINDBID, security model, tokenomics, for projects, roadmap, FAQ, risk notes, age/region gate
- [x] Film rendered in three.js, 5 chapters × desktop + phone, MP4 + WebM, posters
- [x] 45-second trailer with title cards and an original synthesized score
- [x] v2 zero-knowledge design document
- [ ] Solana bytecode build (`anchor build`): needs the Solana toolchain; see below
- [ ] Audits
- [ ] Devnet deployment + keeper + wallet integration
- [ ] AMM pool CPI (v1.1), staking (v1.1)
- [ ] Legal review

### What couldn't run here, and why

The build machine's network blocks the download of Solana's platform tools, so **`anchor build` (compiling to Solana bytecode) was not run**. Instead, the program was compiled for the host and tested end to end with `solana-program-test`. That runs the real Anchor instruction handlers against a real bank, with the real SPL Token and Associated Token programs (bundled as on-chain binaries). Logic, accounts, signer checks, PDAs, lamport and token movements are all exercised. What isn't proven yet: on-chain compute-unit usage and stack limits in the bytecode build. Run `anchor build && anchor test` on a machine with the Solana toolchain before deploying anything.

---

## Rebuild the film and trailer

```bash
npm install                                         # three.js + fonts
node tools/serve.mjs . 8765 &                       # serve the repo
node film/render.mjs --w 1280 --h 720 --out build/frames/desktop
node film/render.mjs --w 720 --h 1280 --out build/frames/mobile
./film/encode.sh                                     # → site/media/ch*.mp4/webm + posters
node trailer/cards.mjs && python3 trailer/build_trailer.py   # → site/media/trailer.mp4
cp engine/blindbid.js site/js/engine.js              # the site uses the same engine
```

Rendering takes about 4 minutes per aspect ratio in software WebGL. Open `film/film.html?play` to watch the scene live in a browser.
