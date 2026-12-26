use anchor_lang::{
    prelude::Pubkey,
    solana_program::{instruction::Instruction, system_program},
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use litesvm::LiteSVM;
use solana_account::Account;
use solana_clock::Clock;
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_program_pack::Pack;
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;
use spl_token_interface::state::{Account as TokenAccount, AccountState, Mint};
use tappay_payments::{
    accounts, instruction,
    state::{PaymentReceipt, PAYMENT_SEED},
};

struct Harness {
    svm: LiteSVM,
    payer: Keypair,
    recipient: Pubkey,
    reference: Pubkey,
}
impl Harness {
    fn new() -> Self {
        let bytes = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../target/deploy/tappay_payments.so"
        ))
        .expect("anchor build must run first");
        // Disable transaction-history deduplication so replay tests reach the actual receipt constraints.
        let mut svm = LiteSVM::new().with_transaction_history(0);
        svm.add_program(tappay_payments::id(), &bytes).unwrap();
        let payer = Keypair::new();
        let recipient = Pubkey::new_unique();
        svm.airdrop(&payer.pubkey(), 10_000_000_000).unwrap();
        svm.airdrop(&recipient, 1_000_000).unwrap();
        let mut clock = svm.get_sysvar::<Clock>();
        clock.unix_timestamp = 1000;
        svm.set_sysvar(&clock);
        Self {
            svm,
            payer,
            recipient,
            reference: Pubkey::new_unique(),
        }
    }
    fn receipt(&self) -> Pubkey {
        Pubkey::find_program_address(
            &[
                PAYMENT_SEED,
                self.payer.pubkey().as_ref(),
                self.reference.as_ref(),
            ],
            &tappay_payments::id(),
        )
        .0
    }
    fn sol(&self, amount: u64, expiry: i64) -> Instruction {
        Instruction::new_with_bytes(
            tappay_payments::id(),
            &instruction::PaySol {
                amount,
                expires_at: expiry,
            }
            .data(),
            accounts::PaySol {
                payer: self.payer.pubkey(),
                recipient: self.recipient,
                reference: self.reference,
                receipt: self.receipt(),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }
    fn send(&mut self, ix: Instruction) -> bool {
        let message = Message::new_with_blockhash(
            &[ix],
            Some(&self.payer.pubkey()),
            &self.svm.latest_blockhash(),
        );
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(message), &[&self.payer])
            .unwrap();
        self.svm.send_transaction(tx).is_ok()
    }
    fn read_receipt(&self) -> PaymentReceipt {
        let account = self.svm.get_account(&self.receipt()).unwrap();
        assert_eq!(account.owner, tappay_payments::id());
        assert_eq!(account.data.len(), PaymentReceipt::SPACE);
        PaymentReceipt::try_deserialize(&mut account.data.as_slice()).unwrap()
    }
    fn rejected_atomically(&mut self, ix: Instruction) {
        let before = self.svm.get_balance(&self.recipient).unwrap();
        assert!(!self.send(ix));
        assert_eq!(self.svm.get_balance(&self.recipient).unwrap(), before);
        assert!(self.svm.get_account(&self.receipt()).is_none());
    }
    fn token_fixture(&mut self) -> (Pubkey, Pubkey, Pubkey) {
        let mint = Pubkey::new_unique();
        let source = Pubkey::new_unique();
        let mint_state = Mint {
            decimals: 6,
            is_initialized: true,
            supply: 2_000_000,
            ..Mint::default()
        };
        let mut data = vec![0; Mint::LEN];
        Mint::pack(mint_state, &mut data).unwrap();
        self.svm
            .set_account(
                mint,
                Account {
                    lamports: 10_000_000,
                    data,
                    owner: spl_token_interface::ID,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        let token = TokenAccount {
            mint,
            owner: self.payer.pubkey(),
            amount: 2_000_000,
            state: AccountState::Initialized,
            ..TokenAccount::default()
        };
        self.set_token(source, token);
        let destination =
            spl_associated_token_account_interface::address::get_associated_token_address(
                &self.recipient,
                &mint,
            );
        (mint, source, destination)
    }
    fn set_token(&mut self, key: Pubkey, token: TokenAccount) {
        let mut data = vec![0; TokenAccount::LEN];
        TokenAccount::pack(token, &mut data).unwrap();
        self.svm
            .set_account(
                key,
                Account {
                    lamports: 10_000_000,
                    data,
                    owner: spl_token_interface::ID,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
    }
    fn token(&self, mint: Pubkey, source: Pubkey, destination: Pubkey, amount: u64) -> Instruction {
        Instruction::new_with_bytes(
            tappay_payments::id(),
            &instruction::PayToken {
                amount,
                expires_at: 1120,
            }
            .data(),
            accounts::PayToken {
                payer: self.payer.pubkey(),
                recipient: self.recipient,
                reference: self.reference,
                receipt: self.receipt(),
                mint,
                source,
                destination,
                token_program: spl_token_interface::ID,
                associated_token_program: spl_associated_token_account_interface::program::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }
    fn token_balance(&self, key: Pubkey) -> u64 {
        TokenAccount::unpack(&self.svm.get_account(&key).unwrap().data)
            .unwrap()
            .amount
    }
}

#[test]
fn sol_transfer_creates_exact_immutable_receipt_and_pays_directly() {
    let mut h = Harness::new();
    let before = h.svm.get_balance(&h.recipient).unwrap();
    let program_balance = h.svm.get_balance(&tappay_payments::id());
    assert!(h.send(h.sol(1_000_000, 1120)));
    assert_eq!(h.svm.get_balance(&h.recipient).unwrap() - before, 1_000_000);
    let r = h.read_receipt();
    assert_eq!(r.version, 1);
    assert_eq!(r.kind, 0);
    assert_eq!(r.payer, h.payer.pubkey());
    assert_eq!(r.recipient, h.recipient);
    assert_eq!(r.reference, h.reference);
    assert_eq!(r.mint, Pubkey::default());
    assert_eq!(r.amount, 1_000_000);
    assert_eq!(r.expires_at, 1120);
    assert_eq!(r.paid_at, 1000);
    assert_eq!(h.svm.get_balance(&tappay_payments::id()), program_balance);
}
#[test]
fn same_payer_reference_cannot_pay_twice_even_with_a_different_amount_or_recipient() {
    let mut h = Harness::new();
    assert!(h.send(h.sol(1_000, 1120)));
    let after = h.svm.get_balance(&h.recipient).unwrap();
    assert!(!h.send(h.sol(2_000, 1120)));
    assert_eq!(h.svm.get_balance(&h.recipient).unwrap(), after);
    h.recipient = Pubkey::new_unique();
    assert!(!h.send(h.sol(1_000, 1120)));
    assert_eq!(h.read_receipt().amount, 1_000);
}
#[test]
fn other_payers_cannot_consume_someone_elses_reference_namespace() {
    let mut h = Harness::new();
    assert!(h.send(h.sol(1_000, 1120)));
    let first = h.receipt();
    h.payer = Keypair::new();
    h.svm.airdrop(&h.payer.pubkey(), 1_000_000_000).unwrap();
    assert_ne!(first, h.receipt());
    assert!(h.send(h.sol(1_000, 1120)));
}
#[test]
fn zero_expired_boundary_and_excessive_lifetime_payments_roll_back() {
    for (amount, expiry) in [(0, 1120), (1, 999), (1, 1000), (1, 1301), (1, i64::MAX)] {
        let mut h = Harness::new();
        h.rejected_atomically(h.sol(amount, expiry));
    }
    let mut h = Harness::new();
    assert!(h.send(h.sol(1, 1300)));
}
#[test]
fn expiry_is_enforced_at_execution_even_after_transaction_preparation() {
    let mut h = Harness::new();
    let ix = h.sol(1_000, 1120);
    let mut clock = h.svm.get_sysvar::<Clock>();
    clock.unix_timestamp = 1121;
    h.svm.set_sysvar(&clock);
    h.rejected_atomically(ix);
}
#[test]
fn self_payment_is_rejected() {
    let mut h = Harness::new();
    h.recipient = h.payer.pubkey();
    let before = h.svm.get_balance(&h.recipient).unwrap();
    assert!(!h.send(h.sol(1_000, 1120)));
    // Payer equals recipient here: only the failed transaction fee is charged.
    assert_eq!(h.svm.get_balance(&h.recipient).unwrap(), before - 5_000);
    assert!(h.svm.get_account(&h.receipt()).is_none());
}
#[test]
fn insufficient_sol_rolls_back_receipt_and_recipient_credit() {
    let mut h = Harness::new();
    h.rejected_atomically(h.sol(u64::MAX, 1120));
}
#[test]
fn wrong_receipt_pda_and_wrong_system_program_are_rejected() {
    for index in [3, 4] {
        let mut h = Harness::new();
        let mut ix = h.sol(1_000, 1120);
        ix.accounts[index].pubkey = if index == 4 {
            spl_token_interface::ID
        } else {
            Pubkey::new_unique()
        };
        h.rejected_atomically(ix);
    }
}
#[test]
fn payer_must_sign_even_when_an_attacker_pays_the_transaction_fee() {
    let mut h = Harness::new();
    let attacker = Keypair::new();
    h.svm.airdrop(&attacker.pubkey(), 1_000_000_000).unwrap();
    let mut ix = h.sol(1_000, 1120);
    ix.accounts[0].is_signer = false;
    let msg =
        Message::new_with_blockhash(&[ix], Some(&attacker.pubkey()), &h.svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[&attacker]).unwrap();
    assert!(h.svm.send_transaction(tx).is_err());
    assert!(h.svm.get_account(&h.receipt()).is_none());
}
#[test]
fn writable_signed_and_aliased_references_are_rejected() {
    let mut h = Harness::new();
    let mut ix = h.sol(1_000, 1120);
    ix.accounts[2].is_writable = true;
    h.rejected_atomically(ix);
    let mut h = Harness::new();
    h.reference = h.payer.pubkey();
    h.rejected_atomically(h.sol(1_000, 1120));
    let mut h = Harness::new();
    h.reference = h.recipient;
    h.rejected_atomically(h.sol(1_000, 1120));
    let mut h = Harness::new();
    h.reference = system_program::ID;
    h.rejected_atomically(h.sol(1_000, 1120));
}
#[test]
fn recipient_must_be_a_system_wallet_account() {
    let mut h = Harness::new();
    h.svm
        .set_account(
            h.recipient,
            Account {
                lamports: 10_000_000,
                data: vec![],
                owner: spl_token_interface::ID,
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
    h.rejected_atomically(h.sol(1_000, 1120));
}
#[test]
fn token_transfer_checks_mint_authority_and_creates_the_canonical_recipient_ata() {
    let mut h = Harness::new();
    let (mint, source, destination) = h.token_fixture();
    assert!(h.svm.get_account(&destination).is_none());
    assert!(h.send(h.token(mint, source, destination, 1_250_000)));
    assert_eq!(h.token_balance(source), 750_000);
    assert_eq!(h.token_balance(destination), 1_250_000);
    let r = h.read_receipt();
    assert_eq!(r.kind, 1);
    assert_eq!(r.mint, mint);
    assert_eq!(r.amount, 1_250_000);
    assert!(!h.send(h.token(mint, source, destination, 1)));
    assert_eq!(h.token_balance(destination), 1_250_000);
}
#[test]
fn wrong_token_owner_mint_frozen_state_and_insufficient_balance_fail_atomically() {
    for scenario in 0..4 {
        let mut h = Harness::new();
        let (mint, source, destination) = h.token_fixture();
        let mut token = TokenAccount::unpack(&h.svm.get_account(&source).unwrap().data).unwrap();
        match scenario {
            0 => token.owner = Pubkey::new_unique(),
            1 => token.mint = Pubkey::new_unique(),
            2 => token.state = AccountState::Frozen,
            _ => token.amount = 1,
        }
        let before = token.amount;
        h.set_token(source, token);
        h.rejected_atomically(h.token(mint, source, destination, 1_250_000));
        assert_eq!(h.token_balance(source), before);
        assert!(h.svm.get_account(&destination).is_none());
    }
}
#[test]
fn arbitrary_destination_and_wrong_token_program_cannot_redirect_funds() {
    for index in [6, 7] {
        let mut h = Harness::new();
        let (mint, source, destination) = h.token_fixture();
        let mut ix = h.token(mint, source, destination, 1);
        ix.accounts[index].pubkey = if index == 7 {
            system_program::ID
        } else {
            source
        };
        h.rejected_atomically(ix);
        assert_eq!(h.token_balance(source), 2_000_000);
    }
}
#[test]
fn a_token_2022_mint_is_rejected_by_the_classic_program_owner_constraint() {
    let mut h = Harness::new();
    let (mint, source, destination) = h.token_fixture();
    let mut account = h.svm.get_account(&mint).unwrap();
    account.owner = Pubkey::new_unique();
    h.svm.set_account(mint, account).unwrap();
    h.rejected_atomically(h.token(mint, source, destination, 1));
}
#[test]
fn replay_receipt_is_shared_across_sol_and_token_paths() {
    let mut h = Harness::new();
    assert!(h.send(h.sol(1, 1120)));
    let (mint, source, destination) = h.token_fixture();
    assert!(!h.send(h.token(mint, source, destination, 1)));
    assert_eq!(h.token_balance(source), 2_000_000);
    assert_eq!(h.read_receipt().kind, 0);
}

#[test]
fn independent_reference_must_not_be_a_signer() {
    let mut h = Harness::new();
    let reference = Keypair::new();
    h.reference = reference.pubkey();
    let mut ix = h.sol(1_000, 1120);
    ix.accounts[2].is_signer = true;
    let msg =
        Message::new_with_blockhash(&[ix], Some(&h.payer.pubkey()), &h.svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[&h.payer, &reference])
        .unwrap();
    assert!(h.svm.send_transaction(tx).is_err());
    assert!(h.svm.get_account(&h.receipt()).is_none());
}
