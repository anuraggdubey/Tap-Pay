use crate::error::PaymentError;
use anchor_lang::prelude::*;

pub const PAYMENT_SEED: &[u8] = b"payment";
pub const MAX_LIFETIME_SECONDS: i64 = 300;

/// Permanent receipt: there is deliberately no close/update/reinitialize instruction.
/// Uniqueness is scoped to (payer, reference), including across assets/recipients.
#[account]
#[derive(InitSpace)]
pub struct PaymentReceipt {
    pub version: u8,
    pub kind: u8,
    pub payer: Pubkey,
    pub recipient: Pubkey,
    pub reference: Pubkey,
    pub mint: Pubkey,
    pub amount: u64,
    pub expires_at: i64,
    pub paid_at: i64,
    pub bump: u8,
}

impl PaymentReceipt {
    pub const SPACE: usize = 8 + Self::INIT_SPACE;

    pub fn settle(&mut self, receipt: Self) {
        emit!(PaymentSettled {
            payer: receipt.payer,
            recipient: receipt.recipient,
            reference: receipt.reference,
            mint: receipt.mint,
            amount: receipt.amount,
            paid_at: receipt.paid_at
        });
        *self = receipt;
    }
}

#[event]
pub struct PaymentSettled {
    pub payer: Pubkey,
    pub recipient: Pubkey,
    pub reference: Pubkey,
    pub mint: Pubkey,
    pub amount: u64,
    pub paid_at: i64,
}

pub fn validate_payment(
    payer: Pubkey,
    recipient: Pubkey,
    amount: u64,
    expires_at: i64,
    now: i64,
) -> Result<()> {
    require!(amount > 0, PaymentError::ZeroAmount);
    require_keys_neq!(payer, recipient, PaymentError::SelfPayment);
    require!(expires_at > now, PaymentError::Expired);
    require!(
        expires_at.saturating_sub(now) <= MAX_LIFETIME_SECONDS,
        PaymentError::InvalidLifetime
    );
    Ok(())
}

pub fn validate_reference(reference: &AccountInfo, forbidden: &[Pubkey]) -> Result<()> {
    require!(
        !reference.is_signer
            && !reference.is_writable
            && *reference.key != Pubkey::default()
            && !forbidden.contains(reference.key),
        PaymentError::InvalidReference
    );
    Ok(())
}
