use std::collections::VecDeque;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use dashmap::mapref::entry::Entry;
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use tiny_keccak::{Hasher, Keccak};
use tokio::sync::Mutex;

use crate::config::{is_valid_bytes32, is_valid_evm_address};
use crate::metrics::GatewayMetrics;

const MAX_QUEUED_PER_SHARD: usize = 1_024;
const MAX_AMOUNT_WEI_LEN: usize = 39; // u128::MAX is 39 decimal digits
const MAX_SEEN_SESSIONS: usize = 16_384;
const SEEN_SESSION_TTL: Duration = Duration::from_secs(900);
pub const MAX_RELAYER_ATTEMPTS: u8 = 3;

const PAY_ERC20_WITH_PERMIT_SIG: &str =
    "payERC20WithPermit(address,address,uint256,bytes32,uint256,uint8,bytes32,bytes32)";

/// Incoming gasless EIP-2612 permit relay request matching `MultiTokenLedger.payERC20WithPermit`.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermitRelayRequest {
    pub chain_id: u64,
    pub token: String,
    pub from: String,
    pub to: String,
    pub amount_wei: String,
    pub session_id_hash: String,
    pub deadline: u64,
    pub v: u8,
    pub r: String,
    pub s: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermitRelayReceipt {
    pub status: &'static str,
    pub relayer_shard: String,
    /// Monotonic local queue sequence number on `relayer_shard` (the actual on-chain EVM nonce
    /// is reconciled against `eth_getTransactionCount(..., "pending")` right before broadcast).
    pub queue_sequence: u64,
    pub session_id_hash: String,
}

#[derive(Debug, Clone)]
pub struct QueuedPermitRelay {
    pub relayer_shard: String,
    pub queue_sequence: u64,
    pub attempts: u8,
    pub request: PermitRelayRequest,
}

/// Unsigned EIP-1559 transaction payload passed to a KMS/HSM `PermitTxSigner`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnsignedRelayTx {
    pub chain_id: u64,
    pub from: String,
    pub to: String,
    pub nonce: u64,
    pub data_hex: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignerError {
    NotConfigured(String),
    SigningFailed(String),
}

impl std::fmt::Display for SignerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SignerError::NotConfigured(msg) | SignerError::SigningFailed(msg) => {
                write!(f, "{msg}")
            }
        }
    }
}

/// Pluggable signer abstraction for gasless permit submission workers (AWS KMS, GCP KMS, HSM).
pub trait PermitTxSigner: Send + Sync {
    fn sign_raw_tx<'a>(
        &'a self,
        tx: &'a UnsignedRelayTx,
    ) -> Pin<Box<dyn Future<Output = Result<String, SignerError>> + Send + 'a>>;
}

/// Default fail-closed production signer: refuses to sign until a real KMS/HSM backend is wired.
#[derive(Debug, Default, Clone, Copy)]
pub struct FailClosedKmsSigner;

impl PermitTxSigner for FailClosedKmsSigner {
    fn sign_raw_tx<'a>(
        &'a self,
        _tx: &'a UnsignedRelayTx,
    ) -> Pin<Box<dyn Future<Output = Result<String, SignerError>> + Send + 'a>> {
        Box::pin(async {
            Err(SignerError::NotConfigured(
                "No production KMS/HSM signer configured; relayer remains fail-closed".to_string(),
            ))
        })
    }
}

/// Deterministic signer for integration tests only (never used in production).
#[derive(Debug, Default, Clone, Copy)]
pub struct MockTestSigner;

impl PermitTxSigner for MockTestSigner {
    fn sign_raw_tx<'a>(
        &'a self,
        tx: &'a UnsignedRelayTx,
    ) -> Pin<Box<dyn Future<Output = Result<String, SignerError>> + Send + 'a>> {
        Box::pin(async move {
            let mut hasher = Keccak::v256();
            hasher.update(tx.from.as_bytes());
            hasher.update(&tx.nonce.to_be_bytes());
            hasher.update(tx.data_hex.as_bytes());
            let mut digest = [0u8; 32];
            hasher.finalize(&mut digest);
            Ok(format!("0x02{}", hex::encode(digest)))
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SubmissionOutcome {
    QueueEmpty,
    Broadcast {
        tx_hash: String,
        nonce: u64,
        shard: String,
    },
    Requeued {
        attempt: u8,
        reason: String,
    },
    Dropped {
        reason: String,
    },
}

#[derive(Debug)]
struct ShardState {
    next_nonce: u64,
    last_broadcast_nonce: Option<u64>,
    queue: VecDeque<QueuedPermitRelay>,
}

#[derive(Debug)]
struct RelayerShard {
    address: String,
    state: Mutex<ShardState>,
}

/// Nonce-sharded gasless relayer pool.
/// Distributes concurrent `payERC20WithPermit` submissions across `N` independent relayer
/// signers so EVM sequential nonces never become a single-wallet bottleneck.
pub struct RelayerPool {
    chain_id: u64,
    shards: Vec<RelayerShard>,
    seen_sessions: DashMap<String, Instant>,
    metrics: Arc<GatewayMetrics>,
}

impl RelayerPool {
    pub fn new(chain_id: u64, shard_addresses: Vec<String>, metrics: Arc<GatewayMetrics>) -> Self {
        let shards = shard_addresses
            .into_iter()
            .filter(|a| is_valid_evm_address(a))
            .map(|address| RelayerShard {
                address: address.to_lowercase(),
                state: Mutex::new(ShardState {
                    next_nonce: 0,
                    last_broadcast_nonce: None,
                    queue: VecDeque::new(),
                }),
            })
            .collect();

        Self {
            chain_id,
            shards,
            seen_sessions: DashMap::new(),
            metrics,
        }
    }

    pub fn chain_id(&self) -> u64 {
        self.chain_id
    }

    pub fn shard_count(&self) -> usize {
        self.shards.len()
    }

    pub async fn pending_count(&self) -> usize {
        let mut total = 0;
        for shard in &self.shards {
            total += shard.state.lock().await.queue.len();
        }
        total
    }

    pub async fn pop_next_for_shard(&self, shard_idx: usize) -> Option<QueuedPermitRelay> {
        let shard = self.shards.get(shard_idx)?;
        shard.state.lock().await.queue.pop_front()
    }

    /// Compute the next gap-free nonce for `shard_idx` using the chain's pending nonce and the
    /// highest nonce actually broadcast by this shard (never advancing on pre-broadcast drops).
    /// Returns `(effective_nonce, conflict_detected)`.
    pub async fn next_broadcast_nonce(
        &self,
        shard_idx: usize,
        chain_pending_nonce: u64,
    ) -> (u64, bool) {
        let Some(shard) = self.shards.get(shard_idx) else {
            return (chain_pending_nonce, false);
        };
        let mut guard = shard.state.lock().await;
        let expected_local = guard.last_broadcast_nonce.map(|n| n + 1).unwrap_or(0);
        let conflict = chain_pending_nonce > expected_local;
        if conflict {
            self.metrics
                .relayer_nonce_conflicts
                .fetch_add(1, Ordering::Relaxed);
        }
        let effective = match guard.last_broadcast_nonce {
            Some(last) => (last + 1).max(chain_pending_nonce),
            None => chain_pending_nonce,
        };
        if guard.next_nonce <= effective {
            guard.next_nonce = effective + 1;
        }
        (effective, conflict)
    }

    /// Record that `nonce` was actually broadcast on `shard_idx` so later items advance cleanly.
    pub async fn mark_nonce_broadcast(&self, shard_idx: usize, nonce: u64) {
        if let Some(shard) = self.shards.get(shard_idx) {
            let mut guard = shard.state.lock().await;
            guard.last_broadcast_nonce = Some(
                guard
                    .last_broadcast_nonce
                    .map(|prev| prev.max(nonce))
                    .unwrap_or(nonce),
            );
            if guard.next_nonce <= nonce {
                guard.next_nonce = nonce + 1;
            }
        }
    }

    /// Re-enqueue a transient failure at the back of its shard queue if within `MAX_RELAYER_ATTEMPTS`.
    pub async fn requeue_with_retry(
        &self,
        shard_idx: usize,
        mut item: QueuedPermitRelay,
    ) -> Result<u8, String> {
        if item.attempts >= MAX_RELAYER_ATTEMPTS {
            return Err("Max relayer retry attempts exhausted".to_string());
        }
        let Some(shard) = self.shards.get(shard_idx) else {
            return Err("Invalid relayer shard index".to_string());
        };
        let mut guard = shard.state.lock().await;
        if guard.queue.len() >= MAX_QUEUED_PER_SHARD {
            return Err("Relayer shard queue is full during retry".to_string());
        }
        item.attempts += 1;
        let attempt = item.attempts;
        guard.queue.push_back(item);
        self.metrics
            .relayer_retry_attempts
            .fetch_add(1, Ordering::Relaxed);
        Ok(attempt)
    }

    fn record_session_if_new(&self, session_hash: &str) -> Result<(), &'static str> {
        let now = Instant::now();
        // Fast-path duplicate check before any eviction so an active entry is never evicted by its own retry.
        if let Some(existing) = self.seen_sessions.get(session_hash) {
            if now.duration_since(*existing) < SEEN_SESSION_TTL {
                return Err("Duplicate sessionIdHash already queued");
            }
        }
        if self.seen_sessions.len() >= MAX_SEEN_SESSIONS {
            let expired: Vec<String> = self
                .seen_sessions
                .iter()
                .filter(|entry| now.duration_since(*entry.value()) >= SEEN_SESSION_TTL)
                .map(|entry| entry.key().clone())
                .collect();
            for key in expired {
                self.seen_sessions.remove(&key);
            }
            // Fail closed if the dedup cache is still full of unexpired sessions so no active
            // session can be evicted and replayed.
            if self.seen_sessions.len() >= MAX_SEEN_SESSIONS {
                return Err("Relayer session dedup cache is full; retry shortly");
            }
        }
        match self.seen_sessions.entry(session_hash.to_string()) {
            Entry::Occupied(mut occ) => {
                if now.duration_since(*occ.get()) < SEEN_SESSION_TTL {
                    return Err("Duplicate sessionIdHash already queued");
                }
                *occ.get_mut() = now;
                Ok(())
            }
            Entry::Vacant(vac) => {
                vac.insert(now);
                Ok(())
            }
        }
    }

    /// Release a previously reserved `sessionIdHash` when a queued item is dropped
    /// before any transaction broadcast is attempted.
    pub fn release_session(&self, session_hash: &str) {
        self.seen_sessions.remove(session_hash);
    }

    /// Validate a gasless permit request, reject duplicate sessions, reserve a monotonic nonce
    /// on the next relayer shard, and retain the payload in the shard's bounded submission queue.
    pub async fn enqueue_permit_relay(
        &self,
        req: &PermitRelayRequest,
    ) -> Result<PermitRelayReceipt, String> {
        let normalized_req = match self.validate_and_normalize_request(req) {
            Ok(normalized) => normalized,
            Err(err) => {
                self.metrics
                    .relayer_requests_rejected
                    .fetch_add(1, Ordering::Relaxed);
                return Err(err);
            }
        };

        if self.shards.is_empty() {
            self.metrics
                .relayer_requests_rejected
                .fetch_add(1, Ordering::Relaxed);
            return Err("No relayer shards configured (set RELAYER_SHARD_ADDRESSES)".to_string());
        }

        // MultiTokenLedger.payERC20WithPermit binds `msg.sender` as the permit owner/payer.
        // Fail fast at enqueue if `from` does not match a configured relayer shard instead of
        // returning HTTP 202 and dropping the request later in the worker.
        let Some(shard) = self
            .shards
            .iter()
            .find(|s| s.address.eq_ignore_ascii_case(&normalized_req.from))
        else {
            self.metrics
                .relayer_requests_rejected
                .fetch_add(1, Ordering::Relaxed);
            return Err(
                "MultiTokenLedger.payERC20WithPermit requires msg.sender == payer; third-party gasless relaying requires a payer-parameterized contract entrypoint"
                    .to_string(),
            );
        };

        if let Err(err) = self.record_session_if_new(&normalized_req.session_id_hash) {
            self.metrics
                .relayer_requests_rejected
                .fetch_add(1, Ordering::Relaxed);
            return Err(err.to_string());
        }

        let queue_sequence = {
            let mut guard = shard.state.lock().await;
            if guard.queue.len() >= MAX_QUEUED_PER_SHARD {
                drop(guard);
                self.seen_sessions.remove(&normalized_req.session_id_hash);
                self.metrics
                    .relayer_requests_rejected
                    .fetch_add(1, Ordering::Relaxed);
                return Err("Relayer shard queue is full; retry shortly".to_string());
            }
            let seq = guard.next_nonce;
            guard.next_nonce += 1;
            guard.queue.push_back(QueuedPermitRelay {
                relayer_shard: shard.address.clone(),
                queue_sequence: seq,
                attempts: 0,
                request: normalized_req.clone(),
            });
            seq
        };

        self.metrics
            .relayer_requests_accepted
            .fetch_add(1, Ordering::Relaxed);

        Ok(PermitRelayReceipt {
            status: "queued",
            relayer_shard: shard.address.clone(),
            queue_sequence,
            session_id_hash: normalized_req.session_id_hash,
        })
    }

    fn validate_and_normalize_request(
        &self,
        req: &PermitRelayRequest,
    ) -> Result<PermitRelayRequest, String> {
        if req.chain_id != self.chain_id {
            return Err(format!(
                "Unsupported chainId {} (expected {})",
                req.chain_id, self.chain_id
            ));
        }
        if !is_valid_evm_address(&req.token) {
            return Err("Invalid token address".to_string());
        }
        if !is_valid_evm_address(&req.from) {
            return Err("Invalid sender address".to_string());
        }
        if !is_valid_evm_address(&req.to) {
            return Err("Invalid recipient address".to_string());
        }
        if req.from.eq_ignore_ascii_case(&req.to) {
            return Err("Self-payment is not permitted".to_string());
        }
        if !is_valid_bytes32(&req.session_id_hash) {
            return Err("Invalid sessionIdHash".to_string());
        }
        if !is_valid_bytes32(&req.r) || !is_valid_bytes32(&req.s) {
            return Err("Invalid permit signature r/s".to_string());
        }
        if req.v != 27 && req.v != 28 {
            return Err("Invalid permit signature v (must be 27 or 28)".to_string());
        }
        if req.amount_wei.is_empty()
            || req.amount_wei.len() > MAX_AMOUNT_WEI_LEN
            || !req.amount_wei.bytes().all(|b| b.is_ascii_digit())
        {
            return Err("Invalid amountWei".to_string());
        }
        let amount: u128 = req
            .amount_wei
            .parse()
            .map_err(|_| "Invalid amountWei".to_string())?;
        if amount == 0 {
            return Err("amountWei must be greater than zero".to_string());
        }
        let now_sec = current_unix_secs();
        if req.deadline <= now_sec {
            return Err("Permit deadline has expired".to_string());
        }
        Ok(PermitRelayRequest {
            chain_id: req.chain_id,
            token: req.token.to_lowercase(),
            from: req.from.to_lowercase(),
            to: req.to.to_lowercase(),
            amount_wei: amount.to_string(),
            session_id_hash: req.session_id_hash.to_lowercase(),
            deadline: req.deadline,
            v: req.v,
            r: req.r.to_lowercase(),
            s: req.s.to_lowercase(),
        })
    }
}

fn current_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// ABI-encode `MultiTokenLedger.payERC20WithPermit(address,address,uint256,bytes32,uint256,uint8,bytes32,bytes32)`.
pub fn encode_pay_erc20_with_permit(req: &PermitRelayRequest) -> Result<String, String> {
    let mut hasher = Keccak::v256();
    hasher.update(PAY_ERC20_WITH_PERMIT_SIG.as_bytes());
    let mut sig_hash = [0u8; 32];
    hasher.finalize(&mut sig_hash);

    let mut out = Vec::with_capacity(4 + 8 * 32);
    out.extend_from_slice(&sig_hash[..4]);

    let token_bytes = decode_hex_fixed::<20>(&req.token, "token")?;
    let to_bytes = decode_hex_fixed::<20>(&req.to, "to")?;
    let amount: u128 = req
        .amount_wei
        .parse()
        .map_err(|_| "Invalid amountWei".to_string())?;
    let session_bytes = decode_hex_fixed::<32>(&req.session_id_hash, "sessionIdHash")?;
    let r_bytes = decode_hex_fixed::<32>(&req.r, "r")?;
    let s_bytes = decode_hex_fixed::<32>(&req.s, "s")?;

    // word 0: address token
    out.extend_from_slice(&[0u8; 12]);
    out.extend_from_slice(&token_bytes);
    // word 1: address to
    out.extend_from_slice(&[0u8; 12]);
    out.extend_from_slice(&to_bytes);
    // word 2: uint256 amount
    out.extend_from_slice(&[0u8; 16]);
    out.extend_from_slice(&amount.to_be_bytes());
    // word 3: bytes32 sessionIdHash
    out.extend_from_slice(&session_bytes);
    // word 4: uint256 deadline
    out.extend_from_slice(&[0u8; 24]);
    out.extend_from_slice(&req.deadline.to_be_bytes());
    // word 5: uint8 v
    out.extend_from_slice(&[0u8; 31]);
    out.push(req.v);
    // word 6: bytes32 r
    out.extend_from_slice(&r_bytes);
    // word 7: bytes32 s
    out.extend_from_slice(&s_bytes);

    Ok(format!("0x{}", hex::encode(out)))
}

fn decode_hex_fixed<const N: usize>(value: &str, label: &str) -> Result<[u8; N], String> {
    let stripped = value
        .strip_prefix("0x")
        .or_else(|| value.strip_prefix("0X"))
        .ok_or_else(|| format!("Invalid hex prefix for {label}"))?;
    let bytes = hex::decode(stripped).map_err(|_| format!("Invalid hex for {label}"))?;
    bytes
        .try_into()
        .map_err(|_| format!("Invalid byte length for {label}"))
}

#[derive(Debug, Deserialize)]
struct JsonRpcStringResponse {
    result: Option<String>,
    error: Option<JsonRpcErrorBody>,
}

#[derive(Debug, Deserialize)]
struct JsonRpcErrorBody {
    code: i64,
    message: String,
}

async fn fetch_pending_nonce(
    client: &reqwest::Client,
    rpc_url: &str,
    address: &str,
) -> Result<u64, String> {
    let body = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "eth_getTransactionCount",
        "params": [address, "pending"]
    });
    let resp = client
        .post(rpc_url)
        .json(&body)
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .map_err(|_| "RPC transport error fetching pending nonce".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("RPC HTTP {} fetching pending nonce", resp.status()));
    }
    let parsed: JsonRpcStringResponse = resp
        .json()
        .await
        .map_err(|_| "Malformed JSON-RPC response for pending nonce".to_string())?;
    if let Some(err) = parsed.error {
        return Err(format!("RPC error {} fetching nonce", err.code));
    }
    let hex_str = parsed
        .result
        .ok_or_else(|| "Missing nonce result from RPC".to_string())?;
    let stripped = hex_str
        .strip_prefix("0x")
        .or_else(|| hex_str.strip_prefix("0X"))
        .unwrap_or(&hex_str);
    u64::from_str_radix(stripped, 16).map_err(|_| "Invalid hex nonce from RPC".to_string())
}

async fn broadcast_raw_tx(
    client: &reqwest::Client,
    rpc_url: &str,
    raw_tx_hex: &str,
) -> Result<String, (bool, String)> {
    let body = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "eth_sendRawTransaction",
        "params": [raw_tx_hex]
    });
    let resp = client
        .post(rpc_url)
        .json(&body)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|_| {
            (
                false,
                "Uncertain RPC transport error broadcasting raw tx; refusing to re-sign"
                    .to_string(),
            )
        })?;
    let status = resp.status();
    if status.is_server_error() || status.as_u16() == 429 {
        return Err((true, format!("Transient RPC HTTP {status}")));
    }
    if !status.is_success() {
        return Err((false, format!("Permanent RPC HTTP {status}")));
    }
    let parsed: JsonRpcStringResponse = resp.json().await.map_err(|_| {
        (
            false,
            "Uncertain malformed JSON-RPC broadcast response; refusing to re-sign".to_string(),
        )
    })?;
    if let Some(err) = parsed.error {
        let lower = err.message.to_lowercase();
        let retryable =
            lower.contains("underpriced") || lower.contains("busy") || err.code == -32005;
        return Err((retryable, format!("RPC error {}", err.code)));
    }
    let tx_hash = parsed.result.ok_or_else(|| {
        (
            false,
            "Missing txHash from eth_sendRawTransaction".to_string(),
        )
    })?;
    if !is_valid_bytes32(&tx_hash) {
        return Err((false, "Malformed txHash from RPC".to_string()));
    }
    Ok(tx_hash.to_lowercase())
}

/// Process a single queued permit relay item for `shard_idx`:
/// 1. Drop expired permits before wasting gas.
/// 2. Encode `MultiTokenLedger.payERC20WithPermit` calldata.
/// 3. Reconcile shard nonce against Monad `eth_getTransactionCount(..., "pending")`.
/// 4. Sign via the pluggable `PermitTxSigner` (fail-closed in production without KMS/HSM).
/// 5. Broadcast via `eth_sendRawTransaction` and requeue transient RPC errors up to `MAX_RELAYER_ATTEMPTS`.
pub async fn process_next_shard_item(
    pool: &RelayerPool,
    shard_idx: usize,
    multi_ledger_address: &str,
    rpc_url: &str,
    client: &reqwest::Client,
    signer: &dyn PermitTxSigner,
    metrics: &GatewayMetrics,
) -> SubmissionOutcome {
    let Some(item) = pool.pop_next_for_shard(shard_idx).await else {
        return SubmissionOutcome::QueueEmpty;
    };

    if !is_valid_evm_address(multi_ledger_address) {
        pool.release_session(&item.request.session_id_hash);
        metrics
            .relayer_submission_failures
            .fetch_add(1, Ordering::Relaxed);
        return SubmissionOutcome::Dropped {
            reason: "Invalid MultiTokenLedger target address".to_string(),
        };
    }

    // MultiTokenLedger.payERC20WithPermit binds `msg.sender` as the permit owner and token payer.
    // Refuse third-party relay submissions where `from != relayer_shard` so the relayer never
    // charges its own shard account or submits guaranteed-revert transactions until a dedicated
    // meta-tx `payERC20WithPermitFrom(address payer, ...)` contract entrypoint is deployed.
    if !item.request.from.eq_ignore_ascii_case(&item.relayer_shard) {
        pool.release_session(&item.request.session_id_hash);
        metrics
            .relayer_submission_failures
            .fetch_add(1, Ordering::Relaxed);
        return SubmissionOutcome::Dropped {
            reason: "MultiTokenLedger.payERC20WithPermit requires msg.sender == payer; third-party gasless relaying requires a payer-parameterized contract entrypoint".to_string(),
        };
    }

    if item.request.deadline <= current_unix_secs() {
        pool.release_session(&item.request.session_id_hash);
        metrics
            .relayer_submission_failures
            .fetch_add(1, Ordering::Relaxed);
        return SubmissionOutcome::Dropped {
            reason: "Permit deadline expired before submission".to_string(),
        };
    }

    let data_hex = match encode_pay_erc20_with_permit(&item.request) {
        Ok(hex) => hex,
        Err(reason) => {
            pool.release_session(&item.request.session_id_hash);
            metrics
                .relayer_submission_failures
                .fetch_add(1, Ordering::Relaxed);
            return SubmissionOutcome::Dropped { reason };
        }
    };

    let session_hash = item.request.session_id_hash.clone();
    let chain_pending = match fetch_pending_nonce(client, rpc_url, &item.relayer_shard).await {
        Ok(n) => n,
        Err(reason) => {
            metrics.relayer_rpc_errors.fetch_add(1, Ordering::Relaxed);
            return match pool.requeue_with_retry(shard_idx, item).await {
                Ok(attempt) => SubmissionOutcome::Requeued { attempt, reason },
                Err(drop_reason) => {
                    pool.release_session(&session_hash);
                    metrics
                        .relayer_submission_failures
                        .fetch_add(1, Ordering::Relaxed);
                    SubmissionOutcome::Dropped {
                        reason: drop_reason,
                    }
                }
            };
        }
    };

    let (effective_nonce, _reconciled) = pool.next_broadcast_nonce(shard_idx, chain_pending).await;

    let unsigned = UnsignedRelayTx {
        chain_id: pool.chain_id(),
        from: item.relayer_shard.clone(),
        to: multi_ledger_address.to_lowercase(),
        nonce: effective_nonce,
        data_hex,
    };

    let raw_tx_hex = match signer.sign_raw_tx(&unsigned).await {
        Ok(raw) => raw,
        Err(err @ SignerError::NotConfigured(_)) => {
            pool.release_session(&session_hash);
            metrics
                .relayer_submission_failures
                .fetch_add(1, Ordering::Relaxed);
            return SubmissionOutcome::Dropped {
                reason: err.to_string(),
            };
        }
        Err(err @ SignerError::SigningFailed(_)) => {
            let reason = err.to_string();
            return match pool.requeue_with_retry(shard_idx, item).await {
                Ok(attempt) => SubmissionOutcome::Requeued { attempt, reason },
                Err(drop_reason) => {
                    pool.release_session(&session_hash);
                    metrics
                        .relayer_submission_failures
                        .fetch_add(1, Ordering::Relaxed);
                    SubmissionOutcome::Dropped {
                        reason: drop_reason,
                    }
                }
            };
        }
    };

    match broadcast_raw_tx(client, rpc_url, &raw_tx_hex).await {
        Ok(tx_hash) => {
            pool.mark_nonce_broadcast(shard_idx, effective_nonce).await;
            metrics
                .relayer_submissions_broadcast
                .fetch_add(1, Ordering::Relaxed);
            SubmissionOutcome::Broadcast {
                tx_hash,
                nonce: effective_nonce,
                shard: item.relayer_shard,
            }
        }
        Err((true, reason)) => {
            metrics.relayer_rpc_errors.fetch_add(1, Ordering::Relaxed);
            match pool.requeue_with_retry(shard_idx, item).await {
                Ok(attempt) => SubmissionOutcome::Requeued { attempt, reason },
                Err(drop_reason) => {
                    pool.release_session(&session_hash);
                    metrics
                        .relayer_submission_failures
                        .fetch_add(1, Ordering::Relaxed);
                    SubmissionOutcome::Dropped {
                        reason: drop_reason,
                    }
                }
            }
        }
        Err((false, reason)) => {
            // Keep session_hash locked on uncertain/permanent broadcast failure so an
            // already-accepted transaction cannot be re-submitted under a new nonce.
            metrics
                .relayer_submission_failures
                .fetch_add(1, Ordering::Relaxed);
            SubmissionOutcome::Dropped { reason }
        }
    }
}
