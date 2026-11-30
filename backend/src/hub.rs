use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

use crate::metrics::GatewayMetrics;

const CHANNEL_CAPACITY: usize = 64;
const MAX_OPTIMISTIC_DEDUP_ENTRIES: usize = 10_000;
const OPTIMISTIC_DEDUP_TTL: Duration = Duration::from_secs(300);

/// JSON event pushed to subscribed receiver WebSockets.
/// Field names match `src/services/paymentStream.ts` (`parsePaymentStreamHint`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PaymentLoggedEvent {
    #[serde(rename = "type")]
    pub event_type: String,
    pub chain_id: u64,
    pub from: String,
    pub to: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_symbol: Option<String>,
    pub amount_wei: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id_hash: Option<String>,
    pub tx_hash: String,
    pub block_number: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finalized: Option<bool>,
}

impl PaymentLoggedEvent {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        chain_id: u64,
        from: String,
        to: String,
        token: Option<String>,
        token_symbol: Option<String>,
        amount_wei: String,
        session_id_hash: Option<String>,
        tx_hash: String,
        block_number: u64,
    ) -> Self {
        Self {
            event_type: "payment_logged".to_string(),
            chain_id,
            from,
            to,
            token,
            token_symbol,
            amount_wei,
            session_id_hash,
            tx_hash,
            block_number,
            finalized: None,
        }
    }

    /// Build a stage-1 optimistic push event (`type: "tx_pending_verified"`, `finalized: false`).
    /// Never masquerades as an on-chain `"payment_logged"` event.
    #[allow(clippy::too_many_arguments)]
    pub fn optimistic(
        chain_id: u64,
        from: String,
        to: String,
        token: Option<String>,
        token_symbol: Option<String>,
        amount_wei: String,
        session_id_hash: Option<String>,
        tx_hash: String,
    ) -> Self {
        Self {
            event_type: "tx_pending_verified".to_string(),
            chain_id,
            from,
            to,
            token,
            token_symbol,
            amount_wei,
            session_id_hash,
            tx_hash,
            block_number: 0,
            finalized: Some(false),
        }
    }
}

/// Sharded per-recipient fan-out hub using `DashMap` + `tokio::sync::broadcast`.
/// Supports 100K+ concurrent receiver subscriptions with O(1) routing and zero global locks.
pub struct PaymentHub {
    channels: DashMap<String, broadcast::Sender<PaymentLoggedEvent>>,
    seen_optimistic_txs: DashMap<String, Instant>,
    metrics: Arc<GatewayMetrics>,
}

impl PaymentHub {
    pub fn new(metrics: Arc<GatewayMetrics>) -> Self {
        Self {
            channels: DashMap::new(),
            seen_optimistic_txs: DashMap::new(),
            metrics,
        }
    }

    /// Subscribe to payment events for a receiver address.
    pub fn subscribe(&self, receiver_address: &str) -> broadcast::Receiver<PaymentLoggedEvent> {
        let key = receiver_address.trim().to_lowercase();
        if let Some(sender) = self.channels.get(&key) {
            return sender.subscribe();
        }
        let sender = self
            .channels
            .entry(key)
            .or_insert_with(|| broadcast::channel(CHANNEL_CAPACITY).0);
        sender.subscribe()
    }

    /// Prune empty channel entries after a receiver disconnects so memory stays bounded.
    pub fn cleanup_if_empty(&self, receiver_address: &str) {
        let key = receiver_address.trim().to_lowercase();
        self.channels
            .remove_if(&key, |_k, sender| sender.receiver_count() == 0);
    }

    /// Check whether an optimistic tx hash was already pushed within its TTL.
    pub fn is_optimistic_tx_seen(&self, tx_hash: &str) -> bool {
        let key = tx_hash.trim().to_lowercase();
        let now = Instant::now();
        self.seen_optimistic_txs
            .get(&key)
            .is_some_and(|seen_at| now.duration_since(*seen_at) < OPTIMISTIC_DEDUP_TTL)
    }

    /// Atomically record an optimistic tx hash if not recently seen (bounded capacity, TTL-pruned).
    /// Returns `true` if newly recorded, `false` if already pushed within TTL or if the cache is
    /// full of unexpired entries (fail-closed against duplicate pushes).
    pub fn try_mark_optimistic_tx(&self, tx_hash: &str) -> bool {
        use dashmap::mapref::entry::Entry;

        let key = tx_hash.trim().to_lowercase();
        let now = Instant::now();

        // Fast-path: check/insert atomically under the shard write lock before pruning.
        if let Entry::Occupied(mut occupied) = self.seen_optimistic_txs.entry(key.clone()) {
            if now.duration_since(*occupied.get()) < OPTIMISTIC_DEDUP_TTL {
                return false;
            }
            occupied.insert(now);
            return true;
        }

        if self.seen_optimistic_txs.len() >= MAX_OPTIMISTIC_DEDUP_ENTRIES {
            self.seen_optimistic_txs
                .retain(|_, seen_at| now.duration_since(*seen_at) < OPTIMISTIC_DEDUP_TTL);
            if self.seen_optimistic_txs.len() >= MAX_OPTIMISTIC_DEDUP_ENTRIES {
                return false;
            }
        }

        match self.seen_optimistic_txs.entry(key) {
            Entry::Occupied(mut occupied) => {
                if now.duration_since(*occupied.get()) < OPTIMISTIC_DEDUP_TTL {
                    false
                } else {
                    occupied.insert(now);
                    true
                }
            }
            Entry::Vacant(vacant) => {
                vacant.insert(now);
                true
            }
        }
    }

    /// Fan out a payment event to every receiver subscribed to `event.to`.
    /// Returns the number of active subscribers notified.
    pub fn publish(&self, event: PaymentLoggedEvent) -> usize {
        let key = event.to.trim().to_lowercase();
        if let Some(sender) = self.channels.get(&key) {
            if let Ok(delivered) = sender.send(event) {
                self.metrics
                    .ws_events_fanned_out
                    .fetch_add(delivered as u64, Ordering::Relaxed);
                return delivered;
            }
        }
        0
    }

    pub fn active_recipient_channels(&self) -> usize {
        self.channels.len()
    }
}
