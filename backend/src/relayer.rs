use std::collections::VecDeque;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

use crate::config::{is_valid_bytes32, is_valid_evm_address};
use crate::metrics::GatewayMetrics;

const MAX_QUEUED_PER_SHARD: usize = 1_024;
const MAX_AMOUNT_WEI_LEN: usize = 39; // u128::MAX is 39 decimal digits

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
    pub assigned_nonce: u64,
    pub session_id_hash: String,
}

#[derive(Debug, Clone)]
pub struct QueuedPermitRelay {
    pub relayer_shard: String,
    pub assigned_nonce: u64,
    pub request: PermitRelayRequest,
}

#[derive(Debug)]
struct ShardState {
    next_nonce: u64,
    queue: VecDeque<QueuedPermitRelay>,
}

#[derive(Debug)]
struct RelayerShard {
    address: String,
    state: Mutex<ShardState>,
}

/// Nonce-sharded gasless relayer pool.
/// Distributes concurrent `payERC20WithPermit` submissions across `N` independent relayer
/// signers so EVM sequential nonces never become a single-wallet bottleneck at 10K TPS.
pub struct RelayerPool {
    chain_id: u64,
    shards: Vec<RelayerShard>,
    rr_cursor: AtomicUsize,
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
                    queue: VecDeque::new(),
                }),
            })
            .collect();

        Self {
            chain_id,
            shards,
            rr_cursor: AtomicUsize::new(0),
            metrics,
        }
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

    /// Validate a gasless permit request, reserve a monotonic nonce on the next relayer shard,
    /// and retain the payload in the shard's bounded submission queue.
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

        let idx = self.rr_cursor.fetch_add(1, Ordering::Relaxed) % self.shards.len();
        let shard = &self.shards[idx];

        let assigned_nonce = {
            let mut guard = shard.state.lock().await;
            if guard.queue.len() >= MAX_QUEUED_PER_SHARD {
                self.metrics
                    .relayer_requests_rejected
                    .fetch_add(1, Ordering::Relaxed);
                return Err("Relayer shard queue is full; retry shortly".to_string());
            }
            let nonce = guard.next_nonce;
            guard.next_nonce += 1;
            guard.queue.push_back(QueuedPermitRelay {
                relayer_shard: shard.address.clone(),
                assigned_nonce: nonce,
                request: normalized_req,
            });
            nonce
        };

        self.metrics
            .relayer_requests_accepted
            .fetch_add(1, Ordering::Relaxed);

        Ok(PermitRelayReceipt {
            status: "queued",
            relayer_shard: shard.address.clone(),
            assigned_nonce,
            session_id_hash: req.session_id_hash.to_lowercase(),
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
        let now_sec = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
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
