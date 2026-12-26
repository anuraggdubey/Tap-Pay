use anchor_lang::prelude::*;

#[error_code]
pub enum PaymentError {
    #[msg("Payment amount must be positive")]
    ZeroAmount,
    #[msg("Payer and recipient must differ")]
    SelfPayment,
    #[msg("Payment request expired")]
    Expired,
    #[msg("Payment expiry exceeds the five-minute maximum")]
    InvalidLifetime,
    #[msg("Reference must be a distinct, readonly, nonsigner account")]
    InvalidReference,
}
