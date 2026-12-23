//! BLINDBID — sealed-bid, uniform-price token launches on Solana.
//!
//! Lifecycle of a launch:
//!   1. `create_launch`  – a project escrows the tokens for sale (+ LP tokens).
//!   2. `commit_bid`     – during the bid window, bidders post a hash of
//!                         (price, amount, salt) and a fixed-size deposit.
//!   3. `reveal_bid`     – after the window, bidders reveal; valid bids are
//!                         added to an aggregated demand book.
//!   4. `finalize`       – anyone computes the single clearing price.
//!   5. `settle`         – anyone settles each commitment: tokens + refund to
//!                         winners, refund to losers, forfeit for no-shows.
//!   6. `finish`         – once every commitment is settled: protocol fee,
//!                         pool seed (SOL + tokens), proceeds and unsold tokens
//!                         to the project.
//!
//! The math lives in `math.rs` and is unit tested there.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::hash::hashv;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

pub mod math;
use math::{Clearing, Outcome, BPS, BUCKETS, MAX_TICKS};

declare_id!("A7bKzvdAWHdw55iRujNJMvef3uwFy8fXPEXe1X7C5cMj");

pub const STATE_OPEN: u8 = 0;
pub const STATE_CLEARED: u8 = 1;
pub const STATE_FAILED: u8 = 2;
pub const STATE_FINISHED: u8 = 3;

pub const MAX_FEE_BPS: u16 = 1_000; // 10%
pub const MAX_FORFEIT_BPS: u16 = 5_000; // 50%
pub const MAX_LP_BPS: u16 = 5_000; // 50%

/// The commitment hash. Everyone (program, JS engine, wallet) must agree on it:
/// sha256( "blindbid:v1" | launch | bidder | price_le | amount_le | salt )
pub fn commitment_hash(
    launch: &Pubkey,
    bidder: &Pubkey,
    price: u64,
    amount: u64,
    salt: &[u8; 32],
) -> [u8; 32] {
    hashv(&[
        b"blindbid:v1",
        launch.as_ref(),
        bidder.as_ref(),
        &price.to_le_bytes(),
        &amount.to_le_bytes(),
        salt,
    ])
    .to_bytes()
}

#[program]
pub mod blindbid {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>, fee_bps: u16) -> Result<()> {
        require!(fee_bps <= MAX_FEE_BPS, BlindError::BadParams);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.treasury = ctx.accounts.treasury.key();
        c.fee_bps = fee_bps;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn create_launch(ctx: Context<CreateLaunch>, p: LaunchParams) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(p.supply > 0, BlindError::BadParams);
        require!(p.tick_size > 0 && p.min_price > 0, BlindError::BadParams);
        require!(
            math::tick_price(p.min_price, p.tick_size, MAX_TICKS - 1).is_some(),
            BlindError::BadParams
        );
        require!(p.commit_end > now, BlindError::BadParams);
        require!(p.reveal_end > p.commit_end, BlindError::BadParams);
        require!(p.forfeit_bps <= MAX_FORFEIT_BPS, BlindError::BadParams);
        require!(p.lp_bps <= MAX_LP_BPS, BlindError::BadParams);

        let l = &mut ctx.accounts.launch;
        l.creator = ctx.accounts.creator.key();
        l.mint = ctx.accounts.mint.key();
        l.launch_id = p.launch_id;
        l.bump = ctx.bumps.launch;
        l.decimals = ctx.accounts.mint.decimals;
        l.supply = p.supply;
        l.lp_tokens = p.lp_tokens;
        l.min_price = p.min_price;
        l.tick_size = p.tick_size;
        l.soft_cap = p.soft_cap;
        l.commit_end = p.commit_end;
        l.reveal_end = p.reveal_end;
        l.forfeit_bps = p.forfeit_bps;
        l.lp_bps = p.lp_bps;
        l.fee_bps = ctx.accounts.config.fee_bps;
        l.state = STATE_OPEN;

        let total = p.supply.checked_add(p.lp_tokens).ok_or(BlindError::Overflow)?;
        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.creator_tokens.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.token_vault.to_account_info(),
                    authority: ctx.accounts.creator.to_account_info(),
                },
            ),
            total,
            l.decimals,
        )?;
        emit!(LaunchCreated { launch: l.key(), supply: p.supply, min_price: p.min_price });
        Ok(())
    }

    pub fn commit_bid(ctx: Context<CommitBid>, index: u16, hash: [u8; 32], bucket: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let l = &mut ctx.accounts.launch;
        require!(l.state == STATE_OPEN, BlindError::WrongPhase);
        require!(now < l.commit_end, BlindError::WrongPhase);
        let deposit = *BUCKETS.get(bucket as usize).ok_or(BlindError::BadBucket)?;

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.bidder.to_account_info(),
                    to: l.to_account_info(),
                },
            ),
            deposit,
        )?;

        let c = &mut ctx.accounts.commitment;
        c.launch = l.key();
        c.bidder = ctx.accounts.bidder.key();
        c.index = index;
        c.hash = hash;
        c.deposit = deposit;
        c.bump = ctx.bumps.commitment;

        l.commit_count = l.commit_count.checked_add(1).ok_or(BlindError::Overflow)?;
        l.deposits = l.deposits.checked_add(deposit).ok_or(BlindError::Overflow)?;
        // Note: we emit the bucket, which is public anyway (it is the deposit).
        emit!(BidCommitted { launch: l.key(), commitment: c.key(), deposit });
        Ok(())
    }

    pub fn reveal_bid(ctx: Context<RevealBid>, price: u64, amount: u64, salt: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let l = &mut ctx.accounts.launch;
        let c = &mut ctx.accounts.commitment;
        require!(l.state == STATE_OPEN, BlindError::WrongPhase);
        require!(now >= l.commit_end && now < l.reveal_end, BlindError::WrongPhase);
        require!(!c.revealed, BlindError::AlreadyRevealed);
        let h = commitment_hash(&l.key(), &c.bidder, price, amount, &salt);
        require!(h == c.hash, BlindError::HashMismatch);

        c.revealed = true;
        c.price = price;
        c.amount = amount;
        l.reveal_count += 1;

        // A revealed bid that breaks the rules is treated like a no-show
        // (forfeit), so "make it invalid on purpose" is not a free exit.
        let tick = math::price_to_tick(l.min_price, l.tick_size, price);
        let affordable = math::cost(price, amount, l.decimals).map(|x| x <= c.deposit).unwrap_or(false);
        if let (Some(t), true, true) = (tick, affordable, amount > 0 && amount <= l.supply) {
            c.valid = true;
            c.tick = t as u8;
            l.demand[t] = l.demand[t].checked_add(amount).ok_or(BlindError::Overflow)?;
        }
        emit!(BidRevealed { launch: l.key(), commitment: c.key(), price, amount, valid: c.valid });
        Ok(())
    }

    pub fn finalize(ctx: Context<Finalize>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let l = &mut ctx.accounts.launch;
        require!(l.state == STATE_OPEN, BlindError::WrongPhase);
        require!(now >= l.reveal_end, BlindError::WrongPhase);
        let r = math::clear(&l.demand, l.supply, l.min_price, l.tick_size, l.decimals, l.soft_cap);
        l.state = if r.outcome == Outcome::Cleared { STATE_CLEARED } else { STATE_FAILED };
        l.clearing_tick = r.clearing_tick as u8;
        l.clearing_price = r.clearing_price;
        l.marginal_fill = r.marginal_fill;
        l.marginal_demand = r.marginal_demand;
        l.sold = r.sold;
        emit!(Finalized { launch: l.key(), cleared: r.outcome == Outcome::Cleared, clearing_price: r.clearing_price, sold: r.sold });
        Ok(())
    }

    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let l = &mut ctx.accounts.launch;
        require!(l.state == STATE_CLEARED || l.state == STATE_FAILED, BlindError::WrongPhase);
        let c = &ctx.accounts.commitment;
        let clearing = l.clearing();
        let rv = if c.revealed && c.valid { Some((c.tick as usize, c.amount)) } else { None };
        let s = math::settle(&clearing, c.deposit, rv, l.decimals, l.forfeit_bps);

        if s.tokens > 0 {
            let id = l.launch_id.to_le_bytes();
            let seeds: &[&[u8]] = &[b"launch", l.creator.as_ref(), &id, &[l.bump]];
            token::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.token_vault.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.bidder_tokens.to_account_info(),
                        authority: l.to_account_info(),
                    },
                    &[seeds],
                ),
                s.tokens,
                l.decimals,
            )?;
        }
        if s.refund > 0 {
            l.sub_lamports(s.refund)?;
            ctx.accounts.bidder.add_lamports(s.refund)?;
        }
        if s.forfeit > 0 {
            l.sub_lamports(s.forfeit)?;
            ctx.accounts.treasury.add_lamports(s.forfeit)?;
        }
        l.collected = l.collected.checked_add(s.payment).ok_or(BlindError::Overflow)?;
        l.distributed = l.distributed.checked_add(s.tokens).ok_or(BlindError::Overflow)?;
        l.forfeited = l.forfeited.checked_add(s.forfeit).ok_or(BlindError::Overflow)?;
        l.settled_count += 1;
        emit!(Settled { launch: l.key(), bidder: c.bidder, tokens: s.tokens, payment: s.payment, refund: s.refund, forfeit: s.forfeit });
        // `close = bidder` on the account returns the commitment's rent.
        Ok(())
    }

    pub fn finish<'info>(ctx: Context<'_, '_, '_, 'info, Finish<'info>>) -> Result<()> {
        let l = &mut ctx.accounts.launch;
        require!(l.state == STATE_CLEARED || l.state == STATE_FAILED, BlindError::WrongPhase);
        require!(l.settled_count == l.commit_count, BlindError::UnsettledBids);
        let id = l.launch_id.to_le_bytes();
        let creator = l.creator;
        let bump = l.bump;
        let seeds: &[&[u8]] = &[b"launch", creator.as_ref(), &id, &[bump]];

        let (fee, lp_sol, to_creator, lp_tok) = if l.state == STATE_CLEARED {
            let fee = (l.collected as u128 * l.fee_bps as u128 / BPS as u128) as u64;
            let lp = (l.collected as u128 * l.lp_bps as u128 / BPS as u128) as u64;
            (fee, lp, l.collected - fee - lp, l.lp_tokens)
        } else {
            (0, 0, 0, 0)
        };
        let unsold = l.supply - l.distributed + (l.lp_tokens - lp_tok);

        let tp = ctx.accounts.token_program.to_account_info();
        let mint = ctx.accounts.mint.to_account_info();
        let vault = ctx.accounts.token_vault.to_account_info();
        let auth = l.to_account_info();
        let send = |to: AccountInfo<'info>, amt: u64| -> Result<()> {
            if amt == 0 { return Ok(()); }
            token::transfer_checked(
                CpiContext::new_with_signer(tp.clone(), TransferChecked { from: vault.clone(), mint: mint.clone(), to, authority: auth.clone() }, &[seeds]),
                amt,
                ctx.accounts.mint.decimals,
            )
        };
        send(ctx.accounts.pool_tokens.to_account_info(), lp_tok)?;
        send(ctx.accounts.creator_tokens.to_account_info(), unsold)?;

        if fee > 0 { l.sub_lamports(fee)?; ctx.accounts.treasury.add_lamports(fee)?; }
        if lp_sol > 0 { l.sub_lamports(lp_sol)?; ctx.accounts.pool.add_lamports(lp_sol)?; }
        if to_creator > 0 { l.sub_lamports(to_creator)?; ctx.accounts.creator.add_lamports(to_creator)?; }

        let p = &mut ctx.accounts.pool;
        p.launch = l.key();
        p.mint = l.mint;
        p.sol = lp_sol;
        p.tokens = lp_tok;
        p.price = l.clearing_price;
        p.bump = ctx.bumps.pool;
        l.state = STATE_FINISHED;
        emit!(Finished { launch: l.key(), fee, lp_sol, lp_tokens: lp_tok, to_creator, unsold });
        Ok(())
    }
}

// ───────────────────────────── accounts ─────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub treasury: Pubkey,
    pub fee_bps: u16,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Launch {
    pub creator: Pubkey,
    pub mint: Pubkey,
    pub launch_id: u64,
    pub bump: u8,
    pub decimals: u8,
    pub state: u8,
    pub supply: u64,
    pub lp_tokens: u64,
    pub min_price: u64,
    pub tick_size: u64,
    pub soft_cap: u64,
    pub commit_end: i64,
    pub reveal_end: i64,
    pub forfeit_bps: u16,
    pub lp_bps: u16,
    pub fee_bps: u16,
    pub commit_count: u32,
    pub reveal_count: u32,
    pub settled_count: u32,
    pub deposits: u64,
    pub demand: [u64; 64],
    pub clearing_tick: u8,
    pub clearing_price: u64,
    pub marginal_fill: u64,
    pub marginal_demand: u64,
    pub sold: u64,
    pub collected: u64,
    pub distributed: u64,
    pub forfeited: u64,
}

impl Launch {
    pub fn clearing(&self) -> Clearing {
        Clearing {
            outcome: if self.state == STATE_CLEARED { Outcome::Cleared } else { Outcome::Failed },
            clearing_tick: self.clearing_tick as usize,
            clearing_price: self.clearing_price,
            marginal_fill: self.marginal_fill,
            marginal_demand: self.marginal_demand,
            sold: self.sold,
        }
    }
}

#[account]
#[derive(InitSpace)]
pub struct Commitment {
    pub launch: Pubkey,
    pub bidder: Pubkey,
    pub index: u16,
    pub hash: [u8; 32],
    pub deposit: u64,
    pub revealed: bool,
    pub valid: bool,
    pub price: u64,
    pub amount: u64,
    pub tick: u8,
    pub bump: u8,
}

/// SOL and tokens set aside to open the trading pool at the clearing price.
/// v1 parks them here (verifiable on chain); v1.1 CPIs into an AMM.
#[account]
#[derive(InitSpace)]
pub struct PoolSeed {
    pub launch: Pubkey,
    pub mint: Pubkey,
    pub sol: u64,
    pub tokens: u64,
    pub price: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct LaunchParams {
    pub launch_id: u64,
    pub supply: u64,
    pub lp_tokens: u64,
    pub min_price: u64,
    pub tick_size: u64,
    pub soft_cap: u64,
    pub commit_end: i64,
    pub reveal_end: i64,
    pub forfeit_bps: u16,
    pub lp_bps: u16,
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub admin: Signer<'info>,
    /// CHECK: any system account can receive fees.
    pub treasury: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(p: LaunchParams)]
pub struct CreateLaunch<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = creator, space = 8 + Launch::INIT_SPACE,
        seeds = [b"launch", creator.key().as_ref(), &p.launch_id.to_le_bytes()], bump)]
    pub launch: Account<'info, Launch>,
    pub mint: Account<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = creator)]
    pub creator_tokens: Account<'info, TokenAccount>,
    #[account(init, payer = creator, associated_token::mint = mint, associated_token::authority = launch)]
    pub token_vault: Account<'info, TokenAccount>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(index: u16)]
pub struct CommitBid<'info> {
    #[account(mut)]
    pub launch: Account<'info, Launch>,
    #[account(init, payer = bidder, space = 8 + Commitment::INIT_SPACE,
        seeds = [b"commit", launch.key().as_ref(), bidder.key().as_ref(), &index.to_le_bytes()], bump)]
    pub commitment: Account<'info, Commitment>,
    #[account(mut)]
    pub bidder: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevealBid<'info> {
    #[account(mut)]
    pub launch: Account<'info, Launch>,
    #[account(mut, has_one = launch, has_one = bidder)]
    pub commitment: Account<'info, Commitment>,
    /// Only the bidder can reveal (the salt is theirs anyway).
    pub bidder: Signer<'info>,
}

#[derive(Accounts)]
pub struct Finalize<'info> {
    #[account(mut)]
    pub launch: Account<'info, Launch>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = treasury)]
    pub config: Account<'info, Config>,
    #[account(mut, has_one = mint)]
    pub launch: Account<'info, Launch>,
    #[account(mut, has_one = launch, has_one = bidder, close = bidder)]
    pub commitment: Account<'info, Commitment>,
    pub mint: Account<'info, Mint>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = launch)]
    pub token_vault: Account<'info, TokenAccount>,
    /// CHECK: receives refunds; pinned by `has_one = bidder` on the commitment.
    #[account(mut)]
    pub bidder: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = payer, associated_token::mint = mint, associated_token::authority = bidder)]
    pub bidder_tokens: Account<'info, TokenAccount>,
    /// CHECK: pinned by `has_one = treasury` on config.
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,
    /// Anyone may crank settlement.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Finish<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = treasury)]
    pub config: Account<'info, Config>,
    #[account(mut, has_one = mint, has_one = creator)]
    pub launch: Account<'info, Launch>,
    pub mint: Account<'info, Mint>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = launch)]
    pub token_vault: Account<'info, TokenAccount>,
    #[account(init, payer = payer, space = 8 + PoolSeed::INIT_SPACE, seeds = [b"pool", launch.key().as_ref()], bump)]
    pub pool: Account<'info, PoolSeed>,
    #[account(init_if_needed, payer = payer, associated_token::mint = mint, associated_token::authority = pool)]
    pub pool_tokens: Account<'info, TokenAccount>,
    /// CHECK: pinned by `has_one = creator`.
    #[account(mut)]
    pub creator: UncheckedAccount<'info>,
    #[account(mut, token::mint = mint, token::authority = creator)]
    pub creator_tokens: Account<'info, TokenAccount>,
    /// CHECK: pinned by `has_one = treasury` on config.
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

// ───────────────────────────── events & errors ─────────────────────────────

#[event] pub struct LaunchCreated { pub launch: Pubkey, pub supply: u64, pub min_price: u64 }
#[event] pub struct BidCommitted { pub launch: Pubkey, pub commitment: Pubkey, pub deposit: u64 }
#[event] pub struct BidRevealed { pub launch: Pubkey, pub commitment: Pubkey, pub price: u64, pub amount: u64, pub valid: bool }
#[event] pub struct Finalized { pub launch: Pubkey, pub cleared: bool, pub clearing_price: u64, pub sold: u64 }
#[event] pub struct Settled { pub launch: Pubkey, pub bidder: Pubkey, pub tokens: u64, pub payment: u64, pub refund: u64, pub forfeit: u64 }
#[event] pub struct Finished { pub launch: Pubkey, pub fee: u64, pub lp_sol: u64, pub lp_tokens: u64, pub to_creator: u64, pub unsold: u64 }

#[error_code]
pub enum BlindError {
    #[msg("Invalid launch parameters")] BadParams,
    #[msg("Not allowed in the current phase")] WrongPhase,
    #[msg("Unknown deposit bucket")] BadBucket,
    #[msg("Bid already revealed")] AlreadyRevealed,
    #[msg("Revealed bid does not match the commitment")] HashMismatch,
    #[msg("Arithmetic overflow")] Overflow,
    #[msg("Some commitments are not settled yet")] UnsettledBids,
}
