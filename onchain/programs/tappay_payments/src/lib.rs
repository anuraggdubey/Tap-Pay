use anchor_lang::prelude::*;
pub mod error;
pub mod instructions;
pub mod state;
pub use instructions::*;
pub use state::*;

declare_id!("8XC7SEseRBVien2uGqvW8sEGLBW6FW5n3iQdqGTLNfwD");

#[program]
pub mod tappay_payments {
    use super::*;

    pub fn pay_sol(ctx: Context<PaySol>, amount: u64, expires_at: i64) -> Result<()> {
        instructions::pay_sol::handle_pay_sol(ctx, amount, expires_at)
    }

    pub fn pay_token(ctx: Context<PayToken>, amount: u64, expires_at: i64) -> Result<()> {
        instructions::pay_token::handle_pay_token(ctx, amount, expires_at)
    }
}
