use crate::state::*;
use anchor_lang::{
    prelude::*,
    system_program::{self, Transfer},
};

#[derive(Accounts)]
pub struct PaySol<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub recipient: SystemAccount<'info>,
    /// CHECK: Used only as a distinct readonly lookup key and PDA seed; validated in handler.
    pub reference: UncheckedAccount<'info>,
    #[account(init, payer = payer, space = PaymentReceipt::SPACE,
        seeds = [PAYMENT_SEED, payer.key().as_ref(), reference.key().as_ref()], bump)]
    pub receipt: Account<'info, PaymentReceipt>,
    pub system_program: Program<'info, System>,
}

pub fn handle_pay_sol(ctx: Context<PaySol>, amount: u64, expires_at: i64) -> Result<()> {
    let a = &ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    validate_payment(a.payer.key(), a.recipient.key(), amount, expires_at, now)?;
    validate_reference(
        &a.reference.to_account_info(),
        &[
            a.payer.key(),
            a.recipient.key(),
            a.receipt.key(),
            a.system_program.key(),
            crate::ID,
        ],
    )?;
    system_program::transfer(
        CpiContext::new(
            a.system_program.key(),
            Transfer {
                from: a.payer.to_account_info(),
                to: a.recipient.to_account_info(),
            },
        ),
        amount,
    )?;
    let receipt = PaymentReceipt {
        version: 1,
        kind: 0,
        payer: a.payer.key(),
        recipient: a.recipient.key(),
        reference: a.reference.key(),
        mint: Pubkey::default(),
        amount,
        expires_at,
        paid_at: now,
        bump: ctx.bumps.receipt,
    };
    ctx.accounts.receipt.settle(receipt);
    Ok(())
}
