//! Pure auction math, shared by the on-chain program and its tests.
//!
//! Everything here is deterministic integer arithmetic. No floats, no clocks,
//! no account access. The JavaScript engine in `/engine` mirrors these rules
//! one-for-one, and both test suites check the same scenarios.

/// Number of price levels a launch can have. Bids must sit on a level:
/// `price = min_price + tick * tick_size`, `0 <= tick < MAX_TICKS`.
pub const MAX_TICKS: usize = 64;

/// Fixed deposit sizes, in lamports. A bidder chooses one. Because every
/// deposit is one of a handful of round numbers, the deposit reveals only a
/// coarse upper bound on the bid, never the bid itself.
pub const BUCKETS: [u64; 7] = [
    100_000_000,     // 0.1 SOL
    500_000_000,     // 0.5 SOL
    1_000_000_000,   // 1 SOL
    5_000_000_000,   // 5 SOL
    10_000_000_000,  // 10 SOL
    50_000_000_000,  // 50 SOL
    100_000_000_000, // 100 SOL
];

pub const BPS: u64 = 10_000;

/// Cost in lamports of `amount` base units at `price` lamports per whole token.
/// Floors, so a bidder never pays for a fraction of a lamport.
pub fn cost(price: u64, amount: u64, decimals: u8) -> Option<u64> {
    let unit = 10u128.checked_pow(decimals as u32)?;
    let c = (price as u128).checked_mul(amount as u128)? / unit;
    u64::try_from(c).ok()
}

/// Price of a tick.
pub fn tick_price(min_price: u64, tick_size: u64, tick: usize) -> Option<u64> {
    min_price.checked_add(tick_size.checked_mul(tick as u64)?)
}

/// Map a price to its tick, if it sits exactly on the grid.
pub fn price_to_tick(min_price: u64, tick_size: u64, price: u64) -> Option<usize> {
    if price < min_price || tick_size == 0 {
        return None;
    }
    let off = price - min_price;
    if off % tick_size != 0 {
        return None;
    }
    let t = off / tick_size;
    if t >= MAX_TICKS as u64 {
        return None;
    }
    Some(t as usize)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// Auction cleared. Winners pay `clearing_price`.
    Cleared,
    /// No valid bids, or the raise would be below the soft cap. Full refunds.
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Clearing {
    pub outcome: Outcome,
    /// Tick everyone pays. Meaningless when `Failed`.
    pub clearing_tick: usize,
    pub clearing_price: u64,
    /// Tokens left for bids exactly at the clearing tick (numerator) ...
    pub marginal_fill: u64,
    /// ... over total demand at that tick (denominator). Bids at the clearing
    /// tick receive `amount * marginal_fill / marginal_demand`, rounded down.
    pub marginal_demand: u64,
    /// Upper bound on tokens sold (before per-bid rounding dust).
    pub sold: u64,
}

/// Uniform-price clearing over an aggregated demand book.
///
/// `demand[t]` = total base units bid at tick `t`.
///
/// Walk from the highest price down, adding demand, until the supply is
/// covered. The tick where that happens is the clearing price; every winner
/// pays it. Bids strictly above get everything they asked for. Bids at the
/// clearing tick share what is left pro rata (so arrival time never matters).
///
/// If total demand is below supply (undersubscribed), every valid bid is
/// filled in full and the price is the lowest valid bid's price.
///
/// If there is no valid demand, or the raise would be below `soft_cap`, the
/// auction fails and everyone is refunded.
pub fn clear(
    demand: &[u64; MAX_TICKS],
    supply: u64,
    min_price: u64,
    tick_size: u64,
    decimals: u8,
    soft_cap: u64,
) -> Clearing {
    let failed = Clearing {
        outcome: Outcome::Failed,
        clearing_tick: 0,
        clearing_price: 0,
        marginal_fill: 0,
        marginal_demand: 0,
        sold: 0,
    };
    if supply == 0 {
        return failed;
    }
    let mut cum: u128 = 0;
    let mut lowest: Option<usize> = None;
    for t in (0..MAX_TICKS).rev() {
        let d = demand[t];
        if d == 0 {
            continue;
        }
        lowest = Some(t);
        if cum + d as u128 >= supply as u128 {
            let fill = (supply as u128 - cum) as u64;
            let price = match tick_price(min_price, tick_size, t) {
                Some(p) => p,
                None => return failed,
            };
            let raise = cost(price, supply, decimals).unwrap_or(u64::MAX);
            if raise < soft_cap {
                return failed;
            }
            return Clearing {
                outcome: Outcome::Cleared,
                clearing_tick: t,
                clearing_price: price,
                marginal_fill: fill,
                marginal_demand: d,
                sold: supply,
            };
        }
        cum += d as u128;
    }
    match lowest {
        None => failed,
        Some(t) => {
            let price = match tick_price(min_price, tick_size, t) {
                Some(p) => p,
                None => return failed,
            };
            let sold = cum as u64;
            let raise = cost(price, sold, decimals).unwrap_or(u64::MAX);
            if raise < soft_cap {
                return failed;
            }
            Clearing {
                outcome: Outcome::Cleared,
                clearing_tick: t,
                clearing_price: price,
                marginal_fill: demand[t],
                marginal_demand: demand[t],
                sold,
            }
        }
    }
}

/// Tokens a single revealed bid receives.
pub fn fill_for(c: &Clearing, bid_tick: usize, amount: u64) -> u64 {
    if c.outcome != Outcome::Cleared {
        return 0;
    }
    if bid_tick > c.clearing_tick {
        amount
    } else if bid_tick == c.clearing_tick {
        if c.marginal_demand == 0 {
            return 0;
        }
        ((amount as u128 * c.marginal_fill as u128) / c.marginal_demand as u128) as u64
    } else {
        0
    }
}

/// Split of a settled bid's deposit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Settlement {
    pub tokens: u64,
    pub payment: u64,
    pub refund: u64,
    pub forfeit: u64,
}

/// Settle one commitment.
/// `revealed_valid = None` means the bid was never revealed (or revealed as an
/// invalid bid): part of the deposit is forfeited, the rest refunded.
pub fn settle(
    c: &Clearing,
    deposit: u64,
    revealed_valid: Option<(usize, u64)>,
    decimals: u8,
    forfeit_bps: u16,
) -> Settlement {
    match revealed_valid {
        None => {
            let forfeit = (deposit as u128 * forfeit_bps as u128 / BPS as u128) as u64;
            Settlement { tokens: 0, payment: 0, refund: deposit - forfeit, forfeit }
        }
        Some((tick, amount)) => {
            if c.outcome == Outcome::Failed {
                return Settlement { tokens: 0, payment: 0, refund: deposit, forfeit: 0 };
            }
            let tokens = fill_for(c, tick, amount);
            let payment = cost(c.clearing_price, tokens, decimals).unwrap_or(deposit).min(deposit);
            Settlement { tokens, payment, refund: deposit - payment, forfeit: 0 }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const D: u8 = 6; // token decimals
    const ONE: u64 = 1_000_000; // one whole token

    fn book(entries: &[(usize, u64)]) -> [u64; MAX_TICKS] {
        let mut b = [0u64; MAX_TICKS];
        for &(t, a) in entries {
            b[t] += a;
        }
        b
    }

    #[test]
    fn cost_floors_and_scales() {
        assert_eq!(cost(1_000, ONE, D), Some(1_000));
        assert_eq!(cost(1_000, ONE / 2, D), Some(500));
        assert_eq!(cost(3, 1, D), Some(0));
        assert_eq!(cost(u64::MAX, u64::MAX, 0), None);
    }

    #[test]
    fn ticks_round_trip() {
        assert_eq!(price_to_tick(100, 10, 100), Some(0));
        assert_eq!(price_to_tick(100, 10, 730), Some(63));
        assert_eq!(price_to_tick(100, 10, 740), None);
        assert_eq!(price_to_tick(100, 10, 105), None);
        assert_eq!(price_to_tick(100, 10, 90), None);
        assert_eq!(tick_price(100, 10, 5), Some(150));
    }

    #[test]
    fn oversubscribed_clears_at_marginal_bid() {
        // supply 100 tokens; bids: 60 @ t10, 30 @ t8, 50 @ t5
        let b = book(&[(10, 60 * ONE), (8, 30 * ONE), (5, 50 * ONE)]);
        let c = clear(&b, 100 * ONE, 1_000, 100, D, 0);
        assert_eq!(c.outcome, Outcome::Cleared);
        assert_eq!(c.clearing_tick, 5);
        assert_eq!(c.clearing_price, 1_500);
        assert_eq!(c.marginal_fill, 10 * ONE);
        assert_eq!(fill_for(&c, 10, 60 * ONE), 60 * ONE);
        assert_eq!(fill_for(&c, 5, 50 * ONE), 10 * ONE);
        assert_eq!(fill_for(&c, 4, 50 * ONE), 0);
    }

    #[test]
    fn exact_cover_fills_everyone_in_full() {
        let b = book(&[(3, 40 * ONE), (2, 60 * ONE)]);
        let c = clear(&b, 100 * ONE, 1_000, 100, D, 0);
        assert_eq!(c.clearing_tick, 2);
        assert_eq!(fill_for(&c, 2, 60 * ONE), 60 * ONE);
    }

    #[test]
    fn ties_are_pro_rata_not_first_come() {
        // three bidders at the same tick, 30 tokens left for 60 demanded
        let b = book(&[(9, 70 * ONE), (4, 10 * ONE), (4, 20 * ONE), (4, 30 * ONE)]);
        let c = clear(&b, 100 * ONE, 1_000, 100, D, 0);
        assert_eq!(c.clearing_tick, 4);
        assert_eq!(fill_for(&c, 4, 10 * ONE), 5 * ONE);
        assert_eq!(fill_for(&c, 4, 20 * ONE), 10 * ONE);
        assert_eq!(fill_for(&c, 4, 30 * ONE), 15 * ONE);
    }

    #[test]
    fn undersubscribed_clears_at_lowest_valid_bid() {
        let b = book(&[(7, 20 * ONE), (3, 30 * ONE)]);
        let c = clear(&b, 100 * ONE, 1_000, 100, D, 0);
        assert_eq!(c.outcome, Outcome::Cleared);
        assert_eq!(c.clearing_tick, 3);
        assert_eq!(c.sold, 50 * ONE);
        assert_eq!(fill_for(&c, 3, 30 * ONE), 30 * ONE);
        assert_eq!(fill_for(&c, 7, 20 * ONE), 20 * ONE);
    }

    #[test]
    fn no_bids_fails() {
        let c = clear(&[0; MAX_TICKS], 100 * ONE, 1_000, 100, D, 0);
        assert_eq!(c.outcome, Outcome::Failed);
    }

    #[test]
    fn soft_cap_not_met_fails_with_full_refund() {
        let b = book(&[(0, 10 * ONE)]);
        // raise would be 10 tokens * 1000 lamports = 10_000 < soft cap 50_000
        let c = clear(&b, 100 * ONE, 1_000, 100, D, 50_000);
        assert_eq!(c.outcome, Outcome::Failed);
        let s = settle(&c, 5_000_000, Some((0, 10 * ONE)), D, 2_000);
        assert_eq!(s, Settlement { tokens: 0, payment: 0, refund: 5_000_000, forfeit: 0 });
    }

    #[test]
    fn unrevealed_forfeits_share_of_deposit() {
        let c = clear(&book(&[(1, ONE)]), ONE, 1_000, 100, D, 0);
        let s = settle(&c, 1_000_000_000, None, D, 1_000);
        assert_eq!(s.forfeit, 100_000_000);
        assert_eq!(s.refund, 900_000_000);
        // forfeits apply even when the auction failed: you committed and hid.
        let f = clear(&[0; MAX_TICKS], ONE, 1_000, 100, D, 0);
        assert_eq!(settle(&f, 1_000, None, D, 1_000).forfeit, 100);
    }

    #[test]
    fn winners_pay_clearing_not_their_bid() {
        let b = book(&[(20, 50 * ONE), (10, 80 * ONE)]);
        let c = clear(&b, 100 * ONE, 1_000_000, 10_000, D, 0);
        assert_eq!(c.clearing_price, 1_100_000);
        let hi = settle(&c, 100_000_000_000, Some((20, 50 * ONE)), D, 0);
        assert_eq!(hi.tokens, 50 * ONE);
        assert_eq!(hi.payment, 55_000_000);
        assert_eq!(hi.refund, 100_000_000_000 - 55_000_000);
    }

    #[test]
    fn sybil_split_gains_nothing() {
        // One bidder with 30 at the marginal tick vs the same 30 split in three.
        let whole = book(&[(9, 90 * ONE), (4, 30 * ONE), (4, 30 * ONE)]);
        let c1 = clear(&whole, 100 * ONE, 1_000, 100, D, 0);
        let one = fill_for(&c1, 4, 30 * ONE);
        let split = book(&[(9, 90 * ONE), (4, 10 * ONE), (4, 10 * ONE), (4, 10 * ONE), (4, 30 * ONE)]);
        let c2 = clear(&split, 100 * ONE, 1_000, 100, D, 0);
        let three = 3 * fill_for(&c2, 4, 10 * ONE);
        assert_eq!(c1.clearing_price, c2.clearing_price);
        assert!(three <= one);
    }

    #[test]
    fn total_filled_never_exceeds_supply() {
        // pseudo-random books
        let mut seed: u64 = 0x9e3779b97f4a7c15;
        for _ in 0..2_000 {
            let mut b = [0u64; MAX_TICKS];
            let mut bids = vec![];
            for _ in 0..(seed % 40 + 1) {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                let t = (seed % MAX_TICKS as u64) as usize;
                let a = seed % (50 * ONE) + 1;
                b[t] += a;
                bids.push((t, a));
            }
            let supply = seed % (300 * ONE) + 1;
            let c = clear(&b, supply, 1_000, 37, D, 0);
            let filled: u64 = bids.iter().map(|&(t, a)| fill_for(&c, t, a)).sum();
            assert!(filled <= supply, "filled {filled} > supply {supply}");
            assert!(filled <= c.sold);
            // rounding dust is at most one base unit per marginal bid
            assert!(c.sold - filled <= bids.len() as u64);
        }
    }
}
