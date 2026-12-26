# TapPay market gateway

Optional Rust/Axum hosting alternative to the deployed Supabase market-gateway function. Run `cargo run` from this directory with an ignored `.env` copied from `.env.example`.

Routes: GET `/health`, `/metrics`, `/v1/prices`, `/v1/tokens/:mint`; POST `/v1/swaps/build`. CoinGecko keys use plan-specific headers. Price timestamps are preserved and stale fallback cannot authorize INR checkout. Token checks use price, mint/freeze authority and pool reserve. Jupiter routes are mainnet-only and must guarantee the requested minimum USDC.

Run `cargo test`, `cargo fmt -- --check`, and `cargo clippy --all-targets -- -D warnings`. Docker builds a non-root release image. Expose behind HTTPS; configure peer-address rate limiting correctly when a reverse proxy is used. The server deliberately does not trust arbitrary forwarded IP headers.
