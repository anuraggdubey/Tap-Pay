# Tap-Pay Rust Gateway

High-concurrency WebSocket payment-event hub, Monad `eth_subscribe("logs")` indexer with HTTP catch-up fallback, Redis/LRU `@username` resolution cache, two-stage optimistic push verifier, and KMS/HSM-ready gasless permit relayer worker.

## Architecture

- **Monad Indexer (`src/indexer.rs`):** Maintains a persistent `wss://` `eth_subscribe("logs")` stream (optional via `MONAD_WS_RPC_URL`), validates subscribe acknowledgements and subscription IDs, filters reorgs (`removed: true`), deduplicates `(txHash, logIndex)` in a bounded 4,096-entry FIFO set, and interleaves incremental HTTP `eth_getLogs` catch-up so disconnects never drop payments. Falls back to HTTP polling when `MONAD_WS_RPC_URL` is unset.
- **Two-Stage Optimistic Push (`POST /v1/tx/optimistic`):** Disabled by default (`OPTIMISTIC_PUSH_ENABLED=false`) and capped by `OPTIMISTIC_MAX_AMOUNT_WEI`. Verifies transaction calldata (`TapPayLedger.payWithLog`, `MultiTokenLedger.payERC20WithLog`, `MultiTokenLedger.payERC20WithPermit`), contract target, `chainId`, `from`, `to`, `token`, `amount`, and `sessionIdHash` directly against Monad RPC (`eth_getTransactionByHash`) before publishing a non-finalized `tx_pending_verified` (`finalized: false`, `blockNumber: 0`) frame. Receivers must still wait for corroborated on-chain finality.
- **Gasless Permit Relayer (`src/relayer.rs`):** Nonce-sharded, bounded submission pool with atomic duplicate `sessionIdHash` rejection, ABI calldata encoding for `MultiTokenLedger.payERC20WithPermit`, gap-free chain pending-nonce tracking (`eth_getTransactionCount`), bounded retry on transient RPC errors, and a pluggable `PermitTxSigner` trait.
  - **Fail-Closed Default:** Production defaults to `RELAYER_SUBMISSION_ENABLED=false` (`501 Not Implemented`) and `FailClosedKmsSigner`, which refuses to sign until a real AWS KMS / GCP KMS / HSM signer implementation is configured. Never supply plaintext private keys in environment variables or source files.
  - **Contract Prerequisite for Third-Party Relaying:** Current `MultiTokenLedger.payERC20WithPermit` charges `msg.sender`; therefore the worker rejects third-party submissions (`from != relayer_shard`) until an audited meta-tx `payERC20WithPermitFrom(address payer, ...)` entrypoint is deployed.

## Configuration

Copy `.env.example` to `.env` (never commit `.env`). Key variables:

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8080` | HTTP + WebSocket listen port |
| `MONAD_RPC_URL` | `https://rpc.monad.xyz` | Monad HTTP JSON-RPC (never logged) |
| `MONAD_WS_RPC_URL` | *(unset)* | Optional `wss://` (or loopback `ws://`) Monad WS RPC |
| `MONAD_CHAIN_ID` | `143` | Expected chain ID |
| `TAPPAY_LEDGER_ADDRESS` | *(unset)* | Deployed `TapPayLedger` address |
| `MULTI_TOKEN_LEDGER_ADDRESS` | *(unset)* | Deployed `MultiTokenLedger` address |
| `REDIS_URL` | *(unset)* | Optional Redis for distributed `@username` cache & rate limiting |
| `OPTIMISTIC_PUSH_ENABLED` | `false` | Gate for `POST /v1/tx/optimistic` |
| `OPTIMISTIC_MAX_AMOUNT_WEI` | `20000000` | Maximum amount eligible for stage-1 optimistic push |
| `RELAYER_SUBMISSION_ENABLED` | `false` | Keep `false` until a real KMS/HSM signer is wired |
| `RELAYER_SHARD_ADDRESSES` | *(unset)* | Comma-separated relayer shard addresses |
| `TRUST_PROXY_HEADERS` | `false` | Enable only behind a trusted reverse proxy |

## Running & Verification

```bash
cd backend
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test --locked
```

## Load Testing (`k6`)

Use `k6/load_test.js` against a deployed gateway + Redis + dedicated Monad RPC to measure actual p50/p95/p99 latency and WebSocket concurrency before making any capacity claims:

```bash
k6 run -e GATEWAY_URL=https://gateway.example.com backend/k6/load_test.js
```

Metrics are exposed in Prometheus format at `GET /metrics` (including WebSocket connections, indexer WS events/reconnects, optimistic pushes, and relayer broadcasts, nonce conflicts, retries, and failures).
