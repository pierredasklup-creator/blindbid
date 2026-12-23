//! End-to-end tests of the BLINDBID program inside solana-program-test.
//! The program runs natively (host build); the SPL Token and Associated Token
//! programs run as the real BPF binaries bundled with solana-program-test.

use anchor_lang::{prelude::*, InstructionData, ToAccountMetas};
use anchor_spl::associated_token::{
    get_associated_token_address, spl_associated_token_account::instruction::create_associated_token_account,
};
use anchor_spl::token::spl_token;
use blindbid::{commitment_hash, math::BUCKETS, LaunchParams};
use solana_program_test::{processor, BanksClientError, ProgramTest, ProgramTestContext};
use solana_sdk::{
    instruction::Instruction, signature::Keypair, signer::Signer, system_instruction, transaction::Transaction,
};

const D: u8 = 6;
const ONE: u64 = 1_000_000;
const SOL: u64 = 1_000_000_000;

fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> anchor_lang::solana_program::entrypoint::ProgramResult {
    // anchor's entry wants `&'info [AccountInfo<'info>]`; clones share the same
    // RefCells, so leaking a copy for the test is sound.
    let accounts: &'static [AccountInfo<'static>] = Box::leak(Box::new(unsafe {
        std::mem::transmute::<Vec<AccountInfo<'_>>, Vec<AccountInfo<'static>>>(accounts.to_vec())
    }));
    blindbid::entry(program_id, accounts, data)
}

struct Env {
    ctx: ProgramTestContext,
    treasury: Pubkey,
    config: Pubkey,
}

impl Env {
    async fn new() -> Self {
        let mut pt = ProgramTest::new("blindbid", blindbid::ID, processor!(process));
        pt.prefer_bpf(false);
        let mut ctx = pt.start_with_context().await;
        let treasury = Keypair::new().pubkey();
        let (config, _) = Pubkey::find_program_address(&[b"config"], &blindbid::ID);
        let mut env = Env { ctx, treasury, config };
        // fund the treasury so it is rent exempt as a plain system account
        let payer = env.ctx.payer.pubkey();
        env.send(&[system_instruction::transfer(&payer, &treasury, SOL)], &[]).await.unwrap();
        let ix = Instruction {
            program_id: blindbid::ID,
            accounts: blindbid::accounts::InitConfig {
                config,
                admin: payer,
                treasury,
                system_program: anchor_lang::system_program::ID,
            }
            .to_account_metas(None),
            data: blindbid::instruction::InitConfig { fee_bps: 200 }.data(),
        };
        env.send(&[ix], &[]).await.unwrap();
        env
    }

    async fn send(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> std::result::Result<(), BanksClientError> {
        let bh = self.ctx.get_new_latest_blockhash().await.unwrap();
        let mut all: Vec<&Keypair> = vec![&self.ctx.payer];
        all.extend_from_slice(signers);
        let tx = Transaction::new_signed_with_payer(ixs, Some(&self.ctx.payer.pubkey()), &all, bh);
        self.ctx.banks_client.process_transaction(tx).await
    }

    async fn now(&mut self) -> i64 {
        self.ctx.banks_client.get_sysvar::<Clock>().await.unwrap().unix_timestamp
    }

    async fn warp_to(&mut self, t: i64) {
        let mut c: Clock = self.ctx.banks_client.get_sysvar().await.unwrap();
        c.unix_timestamp = t;
        self.ctx.set_sysvar(&c);
    }

    async fn lamports(&mut self, k: Pubkey) -> u64 {
        self.ctx.banks_client.get_balance(k).await.unwrap()
    }

    async fn token_balance(&mut self, k: Pubkey) -> u64 {
        match self.ctx.banks_client.get_account(k).await.unwrap() {
            None => 0,
            Some(a) => spl_token::state::Account::unpack_from_slice(&a.data).map(|x| x.amount).unwrap_or(0),
        }
    }

    async fn launch(&mut self, k: Pubkey) -> blindbid::Launch {
        let a = self.ctx.banks_client.get_account(k).await.unwrap().unwrap();
        blindbid::Launch::try_deserialize(&mut a.data.as_slice()).unwrap()
    }

    async fn new_user(&mut self, sol: u64) -> Keypair {
        let k = Keypair::new();
        let payer = self.ctx.payer.pubkey();
        self.send(&[system_instruction::transfer(&payer, &k.pubkey(), sol)], &[]).await.unwrap();
        k
    }
}

use anchor_lang::solana_program::program_pack::Pack;

struct L {
    creator: Keypair,
    mint: Pubkey,
    launch: Pubkey,
    vault: Pubkey,
    creator_ata: Pubkey,
}

async fn make_launch(env: &mut Env, soft_cap: u64) -> L {
    let creator = env.new_user(10 * SOL).await;
    let mint = Keypair::new();
    let rent = env.ctx.banks_client.get_rent().await.unwrap();
    let cp = creator.pubkey();
    let creator_ata = get_associated_token_address(&cp, &mint.pubkey());
    env.send(
        &[
            system_instruction::create_account(&cp, &mint.pubkey(), rent.minimum_balance(82), 82, &spl_token::ID),
            spl_token::instruction::initialize_mint2(&spl_token::ID, &mint.pubkey(), &cp, None, D).unwrap(),
            create_associated_token_account(&cp, &cp, &mint.pubkey(), &spl_token::ID),
            spl_token::instruction::mint_to(&spl_token::ID, &mint.pubkey(), &creator_ata, &cp, &[], 120 * ONE).unwrap(),
        ],
        &[&creator, &mint],
    )
    .await
    .unwrap();

    let now = env.now().await;
    let launch_id = 7u64;
    let (launch, _) =
        Pubkey::find_program_address(&[b"launch", cp.as_ref(), &launch_id.to_le_bytes()], &blindbid::ID);
    let vault = get_associated_token_address(&launch, &mint.pubkey());
    let ix = Instruction {
        program_id: blindbid::ID,
        accounts: blindbid::accounts::CreateLaunch {
            config: env.config,
            launch,
            mint: mint.pubkey(),
            creator_tokens: creator_ata,
            token_vault: vault,
            creator: cp,
            token_program: spl_token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None),
        data: blindbid::instruction::CreateLaunch {
            p: LaunchParams {
                launch_id,
                supply: 100 * ONE,
                lp_tokens: 20 * ONE,
                min_price: 10_000_000,
                tick_size: 1_000_000,
                soft_cap,
                commit_end: now + 100,
                reveal_end: now + 200,
                forfeit_bps: 1_000,
                lp_bps: 2_000,
            },
        }
        .data(),
    };
    env.send(&[ix], &[&creator]).await.unwrap();
    L { creator, mint: mint.pubkey(), launch, vault, creator_ata }
}

struct Bid {
    who: Keypair,
    price: u64,
    amount: u64,
    salt: [u8; 32],
    commitment: Pubkey,
}

async fn commit(env: &mut Env, l: &L, price: u64, amount: u64, bucket: u8) -> Bid {
    let who = env.new_user(BUCKETS[bucket as usize] + SOL).await;
    let salt: [u8; 32] = std::array::from_fn(|i| (i as u8).wrapping_mul(31) ^ (price as u8) ^ (amount as u8));
    let index = 0u16;
    let (commitment, _) = Pubkey::find_program_address(
        &[b"commit", l.launch.as_ref(), who.pubkey().as_ref(), &index.to_le_bytes()],
        &blindbid::ID,
    );
    let hash = commitment_hash(&l.launch, &who.pubkey(), price, amount, &salt);
    let ix = Instruction {
        program_id: blindbid::ID,
        accounts: blindbid::accounts::CommitBid {
            launch: l.launch,
            commitment,
            bidder: who.pubkey(),
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None),
        data: blindbid::instruction::CommitBid { index, hash, bucket }.data(),
    };
    env.send(&[ix], &[&who]).await.unwrap();
    Bid { who, price, amount, salt, commitment }
}

fn reveal_ix(l: &L, b: &Bid, price: u64, amount: u64, salt: [u8; 32]) -> Instruction {
    Instruction {
        program_id: blindbid::ID,
        accounts: blindbid::accounts::RevealBid { launch: l.launch, commitment: b.commitment, bidder: b.who.pubkey() }
            .to_account_metas(None),
        data: blindbid::instruction::RevealBid { price, amount, salt }.data(),
    }
}

fn finalize_ix(l: &L) -> Instruction {
    Instruction {
        program_id: blindbid::ID,
        accounts: blindbid::accounts::Finalize { launch: l.launch }.to_account_metas(None),
        data: blindbid::instruction::Finalize {}.data(),
    }
}

fn settle_ix(env: &Env, l: &L, b: &Bid) -> Instruction {
    Instruction {
        program_id: blindbid::ID,
        accounts: blindbid::accounts::Settle {
            config: env.config,
            launch: l.launch,
            commitment: b.commitment,
            mint: l.mint,
            token_vault: l.vault,
            bidder: b.who.pubkey(),
            bidder_tokens: get_associated_token_address(&b.who.pubkey(), &l.mint),
            treasury: env.treasury,
            payer: env.ctx.payer.pubkey(),
            token_program: spl_token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None),
        data: blindbid::instruction::Settle {}.data(),
    }
}

fn finish_ix(env: &Env, l: &L) -> Instruction {
    let (pool, _) = Pubkey::find_program_address(&[b"pool", l.launch.as_ref()], &blindbid::ID);
    Instruction {
        program_id: blindbid::ID,
        accounts: blindbid::accounts::Finish {
            config: env.config,
            launch: l.launch,
            mint: l.mint,
            token_vault: l.vault,
            pool,
            pool_tokens: get_associated_token_address(&pool, &l.mint),
            creator: l.creator.pubkey(),
            creator_tokens: l.creator_ata,
            treasury: env.treasury,
            payer: env.ctx.payer.pubkey(),
            token_program: spl_token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None),
        data: blindbid::instruction::Finish {}.data(),
    }
}

#[test]
fn commitment_hash_matches_js_engine() {
    // Same vector as engine/test/engine.test.js
    let k = |n: u8| Pubkey::new_from_array([n; 32]);
    let h = commitment_hash(&k(1), &k(2), 1_500, 25 * ONE, &[7u8; 32]);
    let hex: String = h.iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(hex, "851489be4e8cc3f26b6263de050ce0f2bebee78a228c95c9cdd32283a18591ee");
}

#[tokio::test]
async fn full_launch_lifecycle() {
    let mut env = Env::new().await;
    let l = make_launch(&mut env, 0).await;
    let t0 = env.now().await;
    assert_eq!(env.token_balance(l.vault).await, 120 * ONE);

    // Same scenario as the JS end-to-end test.
    let a = commit(&mut env, &l, 20_000_000, 40 * ONE, 2).await;
    let b = commit(&mut env, &l, 15_000_000, 50 * ONE, 2).await;
    let c = commit(&mut env, &l, 15_000_000, 30 * ONE, 1).await;
    let d = commit(&mut env, &l, 12_000_000, 60 * ONE, 2).await;
    let ghost = commit(&mut env, &l, 30_000_000, 10 * ONE, 1).await;

    // revealing during the bid window is refused
    let early = reveal_ix(&l, &a, a.price, a.amount, a.salt);
    assert!(env.send(&[early], &[&a.who]).await.is_err());

    env.warp_to(t0 + 150).await;
    // committing after the window is refused
    let who = env.new_user(2 * SOL).await;
    let (late, _) = Pubkey::find_program_address(
        &[b"commit", l.launch.as_ref(), who.pubkey().as_ref(), &0u16.to_le_bytes()],
        &blindbid::ID,
    );
    let late_ix = Instruction {
        program_id: blindbid::ID,
        accounts: blindbid::accounts::CommitBid {
            launch: l.launch,
            commitment: late,
            bidder: who.pubkey(),
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None),
        data: blindbid::instruction::CommitBid { index: 0, hash: [0; 32], bucket: 0 }.data(),
    };
    assert!(env.send(&[late_ix], &[&who]).await.is_err());

    // lying about the bid is refused
    let lie = reveal_ix(&l, &a, a.price + 1_000_000, a.amount, a.salt);
    assert!(env.send(&[lie], &[&a.who]).await.is_err());

    for x in [&a, &b, &c, &d] {
        let ix = reveal_ix(&l, x, x.price, x.amount, x.salt);
        env.send(&[ix], &[&x.who]).await.unwrap();
    }
    // finalizing before the reveal window ends is refused
    assert!(env.send(&[finalize_ix(&l)], &[]).await.is_err());

    env.warp_to(t0 + 201).await;
    env.send(&[finalize_ix(&l)], &[]).await.unwrap();
    let st = env.launch(l.launch).await;
    assert_eq!(st.state, blindbid::STATE_CLEARED);
    assert_eq!(st.clearing_price, 15_000_000);
    assert_eq!(st.reveal_count, 4);

    let treasury_before = env.lamports(env.treasury).await;
    let before: Vec<u64> = {
        let mut v = vec![];
        for x in [&a, &b, &c, &d, &ghost] {
            v.push(env.lamports(x.who.pubkey()).await);
        }
        v
    };
    for x in [&a, &b, &c, &d] {
        let ix = settle_ix(&env, &l, x);
        env.send(&[ix], &[]).await.unwrap();
    }
    // the project cannot take the money while a commitment is unsettled
    assert!(env.send(&[finish_ix(&env, &l)], &[]).await.is_err());
    let ix = settle_ix(&env, &l, &ghost);
    env.send(&[ix], &[]).await.unwrap();

    // tokens: winners above the price get all; marginal bids share pro rata
    assert_eq!(env.token_balance(get_associated_token_address(&a.who.pubkey(), &l.mint)).await, 40 * ONE);
    assert_eq!(env.token_balance(get_associated_token_address(&b.who.pubkey(), &l.mint)).await, 37_500_000);
    assert_eq!(env.token_balance(get_associated_token_address(&c.who.pubkey(), &l.mint)).await, 22_500_000);
    assert_eq!(env.token_balance(get_associated_token_address(&d.who.pubkey(), &l.mint)).await, 0);

    // SOL: everyone paid the same price (0.015 SOL/token); rent of the closed
    // commitment comes back too, so compare with >=.
    let after_a = env.lamports(a.who.pubkey()).await;
    assert!(after_a >= before[0] + BUCKETS[2] - 600_000_000);
    let after_d = env.lamports(d.who.pubkey()).await;
    assert!(after_d >= before[3] + BUCKETS[2]); // loser: full refund
    let after_g = env.lamports(ghost.who.pubkey()).await;
    assert!(after_g >= before[4] + BUCKETS[1] * 9 / 10); // no-show: 10% forfeit
    assert!(after_g < before[4] + BUCKETS[1]);
    assert_eq!(env.lamports(env.treasury).await, treasury_before + BUCKETS[1] / 10);

    // finish: fee, pool seed, proceeds, unsold tokens
    let creator_sol = env.lamports(l.creator.pubkey()).await;
    env.send(&[finish_ix(&env, &l)], &[]).await.unwrap();
    let collected = 600_000_000 + 562_500_000 + 337_500_000u64;
    let fee = collected * 200 / 10_000;
    let lp = collected * 2_000 / 10_000;
    assert_eq!(env.lamports(env.treasury).await, treasury_before + BUCKETS[1] / 10 + fee);
    assert_eq!(env.lamports(l.creator.pubkey()).await, creator_sol + collected - fee - lp);
    let (pool, _) = Pubkey::find_program_address(&[b"pool", l.launch.as_ref()], &blindbid::ID);
    assert_eq!(env.token_balance(get_associated_token_address(&pool, &l.mint)).await, 20 * ONE);
    assert_eq!(env.token_balance(l.creator_ata).await, 0); // 100 sold exactly, nothing unsold
    assert_eq!(env.token_balance(l.vault).await, 0);
    let st = env.launch(l.launch).await;
    assert_eq!(st.state, blindbid::STATE_FINISHED);
    // finishing twice is impossible
    assert!(env.send(&[finish_ix(&env, &l)], &[]).await.is_err());
}

#[tokio::test]
async fn soft_cap_missed_refunds_everyone() {
    let mut env = Env::new().await;
    let l = make_launch(&mut env, 100 * SOL).await;
    let t0 = env.now().await;
    let a = commit(&mut env, &l, 20_000_000, 40 * ONE, 2).await;
    env.warp_to(t0 + 150).await;
    let ix = reveal_ix(&l, &a, a.price, a.amount, a.salt);
    env.send(&[ix], &[&a.who]).await.unwrap();
    env.warp_to(t0 + 201).await;
    env.send(&[finalize_ix(&l)], &[]).await.unwrap();
    assert_eq!(env.launch(l.launch).await.state, blindbid::STATE_FAILED);
    let before = env.lamports(a.who.pubkey()).await;
    let ix = settle_ix(&env, &l, &a);
    env.send(&[ix], &[]).await.unwrap();
    assert!(env.lamports(a.who.pubkey()).await >= before + BUCKETS[2]);
    env.send(&[finish_ix(&env, &l)], &[]).await.unwrap();
    assert_eq!(env.token_balance(l.creator_ata).await, 120 * ONE);
}

#[tokio::test]
async fn settle_twice_is_impossible() {
    let mut env = Env::new().await;
    let l = make_launch(&mut env, 0).await;
    let t0 = env.now().await;
    let a = commit(&mut env, &l, 10_000_000, 10 * ONE, 1).await;
    env.warp_to(t0 + 150).await;
    let ix = reveal_ix(&l, &a, a.price, a.amount, a.salt);
    env.send(&[ix], &[&a.who]).await.unwrap();
    env.warp_to(t0 + 201).await;
    env.send(&[finalize_ix(&l)], &[]).await.unwrap();
    let ix = settle_ix(&env, &l, &a);
    env.send(&[ix.clone()], &[]).await.unwrap();
    assert!(env.send(&[ix], &[]).await.is_err()); // commitment account is closed
}
