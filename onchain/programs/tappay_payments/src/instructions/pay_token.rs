use crate::state::*;
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, TransferChecked},
};

#[derive(Accounts)]
pub struct PayToken<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub recipient: SystemAccount<'info>,
    /// CHECK: Used only as a distinct readonly lookup key and PDA seed; validated in handler.
    pub reference: UncheckedAccount<'info>,
    #[account(init, payer = payer, space = PaymentReceipt::SPACE,
        seeds = [PAYMENT_SEED, payer.key().as_ref(), reference.key().as_ref()], bump)]
    pub receipt: Account<'info, PaymentReceipt>,
    pub mint: Account<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = payer)]
    pub source: Account<'info, TokenAccount>,
    #[account(init_if_needed, payer = payer, associated_token::mint = mint,
        associated_token::authority = recipient, associated_token::token_program = token_program)]
    pub destination: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle_pay_token(ctx: Context<PayToken>, amount: u64, expires_at: i64) -> Result<()> {
    let a = &ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    validate_payment(a.payer.key(), a.recipient.key(), amount, expires_at, now)?;
    validate_reference(
        &a.reference.to_account_info(),
        &[
            a.payer.key(),
            a.recipient.key(),
            a.receipt.key(),
            a.mint.key(),
            a.source.key(),
            a.destination.key(),
            a.token_program.key(),
            a.associated_token_program.key(),
            a.system_program.key(),
            crate::ID,
        ],
    )?;
    token::transfer_checked(
        CpiContext::new(
            a.token_program.key(),
            TransferChecked {
                from: a.source.to_account_info(),
                mint: a.mint.to_account_info(),
                to: a.destination.to_account_info(),
                authority: a.payer.to_account_info(),
            },
        ),
        amount,
        a.mint.decimals,
    )?;
    let receipt = PaymentReceipt {
        version: 1,
        kind: 1,
        payer: a.payer.key(),
        recipient: a.recipient.key(),
        reference: a.reference.key(),
        mint: a.mint.key(),
        amount,
        expires_at,
        paid_at: now,
        bump: ctx.bumps.receipt,
    };
    ctx.accounts.receipt.settle(receipt);
    Ok(())
}
