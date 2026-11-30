use std::collections::{HashSet, VecDeque};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tiny_keccak::{Hasher, Keccak};
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tracing::{info, warn};

use crate::config::GatewayConfig;
use crate::hub::{PaymentHub, PaymentLoggedEvent};
use crate::metrics::GatewayMetrics;

/// Monad RPC enforces a maximum 100 inclusive block span per `eth_getLogs` request.
pub const MAX_LOG_BLOCK_RANGE: u64 = 100;

/// Maximum `(tx_hash, log_index)` keys retained in memory to deduplicate WS + HTTP catch-up logs.
const MAX_DEDUP_ENTRIES: usize = 4_096;
const WS_RPC_PING_INTERVAL: Duration = Duration::from_secs(25);
const WS_RPC_READ_TIMEOUT: Duration = Duration::from_secs(60);
const WS_RPC_WRITE_TIMEOUT: Duration = Duration::from_secs(5);
const WS_SUBSCRIBE_ACK_TIMEOUT: Duration = Duration::from_secs(10);
const WS_RECONNECT_INITIAL_MS: u64 = 500;
const WS_RECONNECT_MAX_MS: u64 = 15_000;
const MAX_HTTP_CATCHUP_BATCHES: usize = 50;

const TAPPAY_LEDGER_EVENT_SIG: &str = "PaymentLogged(address,address,uint256,bytes32,uint256)";
const MULTI_LEDGER_EVENT_SIG: &str = "PaymentLogged(address,address,address,uint256,bytes32)";

pub fn topic_hash(signature: &str) -> String {
    let mut keccak = Keccak::v256();
    let mut output = [0u8; 32];
    keccak.update(signature.as_bytes());
    keccak.finalize(&mut output);
    format!("0x{}", hex::encode(output))
}

#[derive(Debug, Deserialize)]
struct JsonRpcResponse<T> {
    result: Option<T>,
    error: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct WsSubscriptionEnvelope {
    method: Option<String>,
    params: Option<WsSubscriptionParams>,
}

#[derive(Debug, Deserialize)]
struct WsSubscriptionParams {
    subscription: Option<String>,
    result: Option<RawRpcLog>,
}

#[derive(Debug, Deserialize)]
struct WsSubscribeAckEnvelope {
    id: Option<serde_json::Value>,
    result: Option<serde_json::Value>,
    error: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RawRpcLog {
    pub address: String,
    pub topics: Vec<String>,
    pub data: String,
    pub transaction_hash: Option<String>,
    pub block_number: Option<String>,
    #[serde(default)]
    pub log_index: Option<String>,
    #[serde(default)]
    pub removed: Option<bool>,
}

/// Bounded FIFO deduplicator for `(tx_hash, log_index)` keys across WS and HTTP catch-up paths.
pub struct LogDeduplicator {
    capacity: usize,
    seen: HashSet<String>,
    order: VecDeque<String>,
}

impl LogDeduplicator {
    pub fn new(capacity: usize) -> Self {
        let cap = capacity.max(1);
        Self {
            capacity: cap,
            seen: HashSet::with_capacity(cap.min(1024)),
            order: VecDeque::with_capacity(cap.min(1024)),
        }
    }

    /// Returns `true` if `key` has not been seen yet (and records it), or `false` if duplicate.
    pub fn mark_if_new(&mut self, key: String) -> bool {
        if self.seen.contains(&key) {
            return false;
        }
        if self.order.len() >= self.capacity {
            if let Some(oldest) = self.order.pop_front() {
                self.seen.remove(&oldest);
            }
        }
        self.seen.insert(key.clone());
        self.order.push_back(key);
        true
    }

    pub fn len(&self) -> usize {
        self.seen.len()
    }

    pub fn is_empty(&self) -> bool {
        self.seen.is_empty()
    }
}

/// Parse a JSON-RPC response frame for an `eth_subscribe` request with `expected_id`.
/// Returns `None` if the frame is not a response for `expected_id`, `Some(Ok(sub_id))` on
/// valid acknowledgement, or `Some(Err(reason))` if rejected or malformed.
pub fn parse_ws_subscribe_ack(
    raw_text: &str,
    expected_id: u64,
) -> Option<Result<String, &'static str>> {
    let envelope: WsSubscribeAckEnvelope = serde_json::from_str(raw_text).ok()?;
    let id_matches = envelope
        .id
        .as_ref()
        .and_then(|v| v.as_u64())
        .is_some_and(|id| id == expected_id);
    if !id_matches {
        return None;
    }
    if envelope.error.is_some() {
        return Some(Err("ws eth_subscribe rejected by RPC"));
    }
    match envelope.result.and_then(|v| v.as_str().map(str::to_string)) {
        Some(sub_id) if !sub_id.trim().is_empty() => Some(Ok(sub_id)),
        _ => Some(Err("ws eth_subscribe returned invalid subscription id")),
    }
}

/// Extract a non-removed `RawRpcLog` from a JSON-RPC `eth_subscription` WebSocket frame,
/// optionally requiring the notification's `params.subscription` to match `expected_sub_id`.
pub fn parse_ws_subscription_log_for_sub(
    raw_text: &str,
    expected_sub_id: Option<&str>,
) -> Option<RawRpcLog> {
    let envelope: WsSubscriptionEnvelope = serde_json::from_str(raw_text).ok()?;
    if envelope.method.as_deref() != Some("eth_subscription") {
        return None;
    }
    let params = envelope.params?;
    if let Some(expected) = expected_sub_id {
        if params.subscription.as_deref() != Some(expected) {
            return None;
        }
    }
    let log = params.result?;
    if log.removed == Some(true) {
        return None;
    }
    Some(log)
}

/// Extract a non-removed `RawRpcLog` from a JSON-RPC `eth_subscription` WebSocket frame.
pub fn parse_ws_subscription_log(raw_text: &str) -> Option<RawRpcLog> {
    parse_ws_subscription_log_for_sub(raw_text, None)
}

/// Build a stable deduplication key for a raw RPC log.
pub fn log_dedup_key(log: &RawRpcLog) -> Option<String> {
    let tx_hash = log.transaction_hash.as_deref()?.trim().to_lowercase();
    let idx = log
        .log_index
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .unwrap_or_else(|| "0x0".to_string());
    Some(format!("{tx_hash}:{idx}"))
}

/// Decode a raw `PaymentLogged` log from either TapPayLedger or MultiTokenLedger.
pub fn decode_payment_log(log: &RawRpcLog, chain_id: u64) -> Option<PaymentLoggedEvent> {
    if log.removed == Some(true) {
        return None;
    }
    let topic0 = log.topics.first()?.to_lowercase();
    let tappay_topic = topic_hash(TAPPAY_LEDGER_EVENT_SIG);
    let multi_topic = topic_hash(MULTI_LEDGER_EVENT_SIG);

    let tx_hash = log.transaction_hash.clone()?;
    let block_number = parse_hex_u64(log.block_number.as_deref()?)?;
    let data_bytes = hex::decode(log.data.strip_prefix("0x").unwrap_or(&log.data)).ok()?;

    if topic0 == tappay_topic {
        // PaymentLogged(address indexed from, address indexed to, uint256 amount, bytes32 sessionId, uint256 timestamp)
        if log.topics.len() < 3 || data_bytes.len() < 64 {
            return None;
        }
        let from = topic_to_address(&log.topics[1])?;
        let to = topic_to_address(&log.topics[2])?;
        let amount_wei = be_word_to_decimal(&data_bytes[0..32])?;
        let session_id_hash = format!("0x{}", hex::encode(&data_bytes[32..64]));

        return Some(PaymentLoggedEvent::new(
            chain_id,
            from,
            to,
            None,
            Some("MON".to_string()),
            amount_wei,
            Some(session_id_hash),
            tx_hash,
            block_number,
        ));
    }

    if topic0 == multi_topic {
        // PaymentLogged(address indexed from, address indexed to, address indexed token, uint256 amount, bytes32 sessionIdHash)
        if log.topics.len() < 4 || data_bytes.len() < 64 {
            return None;
        }
        let from = topic_to_address(&log.topics[1])?;
        let to = topic_to_address(&log.topics[2])?;
        let token = topic_to_address(&log.topics[3])?;
        let amount_wei = be_word_to_decimal(&data_bytes[0..32])?;
        let session_id_hash = format!("0x{}", hex::encode(&data_bytes[32..64]));
        let is_native = token == "0x0000000000000000000000000000000000000000";

        return Some(PaymentLoggedEvent::new(
            chain_id,
            from,
            to,
            if is_native { None } else { Some(token) },
            if is_native {
                Some("MON".to_string())
            } else {
                None
            },
            amount_wei,
            Some(session_id_hash),
            tx_hash,
            block_number,
        ));
    }

    None
}

fn topic_to_address(topic: &str) -> Option<String> {
    let clean = topic
        .strip_prefix("0x")
        .or_else(|| topic.strip_prefix("0X"))?;
    if clean.len() != 64 || !clean.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(format!("0x{}", clean[24..64].to_lowercase()))
}

fn parse_hex_u64(hex_str: &str) -> Option<u64> {
    let clean = hex_str
        .strip_prefix("0x")
        .or_else(|| hex_str.strip_prefix("0X"))
        .unwrap_or(hex_str);
    u64::from_str_radix(clean, 16).ok()
}

/// Convert a 32-byte big-endian unsigned integer into a base-10 string without external bigint deps.
fn be_word_to_decimal(word: &[u8]) -> Option<String> {
    if word.len() != 32 {
        return None;
    }
    if word[0..16].iter().all(|&b| b == 0) {
        let mut buf = [0u8; 16];
        buf.copy_from_slice(&word[16..32]);
        return Some(u128::from_be_bytes(buf).to_string());
    }
    let mut digits: Vec<u8> = vec![0];
    for &byte in word {
        let mut carry = byte as u32;
        for d in &mut digits {
            let val = (*d as u32) * 256 + carry;
            *d = (val % 10) as u8;
            carry = val / 10;
        }
        while carry > 0 {
            digits.push((carry % 10) as u8);
            carry /= 10;
        }
    }
    while digits.len() > 1 && *digits.last()? == 0 {
        digits.pop();
    }
    Some(
        digits
            .into_iter()
            .rev()
            .map(|d| (b'0' + d) as char)
            .collect(),
    )
}

/// Spawn the background Monad event indexer.
/// Uses persistent `eth_subscribe("logs")` WebSocket streaming when `MONAD_WS_RPC_URL` is
/// configured, with automatic HTTP `eth_getLogs` catch-up on reconnects; falls back to
/// HTTP polling when no WebSocket RPC URL is configured.
pub fn spawn_monad_indexer(
    config: GatewayConfig,
    hub: Arc<PaymentHub>,
    metrics: Arc<GatewayMetrics>,
) {
    let mut addresses = Vec::new();
    if let Some(addr) = config.tappay_ledger_address.clone() {
        addresses.push(addr);
    }
    if let Some(addr) = config.multi_token_ledger_address.clone() {
        addresses.push(addr);
    }
    if addresses.is_empty() {
        info!("No ledger addresses configured; Monad event indexer is idle.");
        return;
    }

    let topics = vec![
        topic_hash(TAPPAY_LEDGER_EVENT_SIG),
        topic_hash(MULTI_LEDGER_EVENT_SIG),
    ];

    tokio::spawn(async move {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(8))
            .build()
            .expect("failed to build reqwest client");
        let mut dedup = LogDeduplicator::new(MAX_DEDUP_ENTRIES);

        if let Some(ws_url) = config.monad_ws_rpc_url.clone() {
            info!(
                chain_id = config.monad_chain_id,
                ledger_count = addresses.len(),
                mode = "ws_subscribe_with_http_catchup",
                "Monad PaymentLogged indexer started"
            );
            run_ws_indexer_with_catchup(
                &client, &config, &ws_url, &addresses, &topics, &hub, &metrics, &mut dedup,
            )
            .await;
        } else {
            info!(
                chain_id = config.monad_chain_id,
                ledger_count = addresses.len(),
                poll_ms = config.indexer_poll_ms,
                mode = "http_poll",
                "Monad PaymentLogged indexer started"
            );
            run_http_poll_loop(
                &client, &config, &addresses, &topics, &hub, &metrics, &mut dedup,
            )
            .await;
        }
    });
}

#[allow(clippy::too_many_arguments)]
async fn run_ws_indexer_with_catchup(
    client: &reqwest::Client,
    config: &GatewayConfig,
    ws_url: &str,
    addresses: &[String],
    topics: &[String],
    hub: &PaymentHub,
    metrics: &GatewayMetrics,
    dedup: &mut LogDeduplicator,
) {
    let mut backoff_ms = WS_RECONNECT_INITIAL_MS;
    let mut next_block: Option<u64> = None;

    loop {
        let mut session_acked = false;
        match run_single_ws_session(
            client,
            config,
            ws_url,
            addresses,
            topics,
            hub,
            metrics,
            dedup,
            &mut next_block,
            &mut session_acked,
        )
        .await
        {
            Ok(()) => {
                backoff_ms = WS_RECONNECT_INITIAL_MS;
            }
            Err(reason) => {
                metrics.indexer_rpc_errors.fetch_add(1, Ordering::Relaxed);
                warn!(reason = %reason, "Monad WS eth_subscribe session ended; running HTTP catch-up");
                if session_acked {
                    backoff_ms = WS_RECONNECT_INITIAL_MS;
                }
            }
        }

        // Catch up any blocks missed while the WebSocket was down.
        let _ = http_catchup_to_head(
            client,
            config,
            addresses,
            topics,
            hub,
            metrics,
            dedup,
            &mut next_block,
        )
        .await;

        metrics
            .indexer_ws_reconnects
            .fetch_add(1, Ordering::Relaxed);
        tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
        backoff_ms = (backoff_ms.saturating_mul(2)).min(WS_RECONNECT_MAX_MS);
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_single_ws_session(
    client: &reqwest::Client,
    config: &GatewayConfig,
    ws_url: &str,
    addresses: &[String],
    topics: &[String],
    hub: &PaymentHub,
    metrics: &GatewayMetrics,
    dedup: &mut LogDeduplicator,
    next_block: &mut Option<u64>,
    session_acked: &mut bool,
) -> Result<(), &'static str> {
    let (ws_stream, _) = tokio::time::timeout(
        Duration::from_secs(10),
        tokio_tungstenite::connect_async(ws_url),
    )
    .await
    .map_err(|_| "ws connect timeout")?
    .map_err(|_| "ws connect error")?;

    let (mut ws_tx, mut ws_rx) = ws_stream.split();
    let sub_req = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "eth_subscribe",
        "params": [
            "logs",
            {
                "address": addresses,
                "topics": [topics]
            }
        ]
    });
    tokio::time::timeout(
        WS_RPC_WRITE_TIMEOUT,
        ws_tx.send(WsMessage::Text(sub_req.to_string())),
    )
    .await
    .map_err(|_| "ws subscribe write timeout")?
    .map_err(|_| "ws subscribe send error")?;

    // Await the JSON-RPC acknowledgement for id=1 before treating the subscription as active.
    let ack_deadline = tokio::time::sleep(WS_SUBSCRIBE_ACK_TIMEOUT);
    tokio::pin!(ack_deadline);
    let subscription_id = loop {
        tokio::select! {
            _ = &mut ack_deadline => return Err("ws subscribe ack timeout"),
            frame = ws_rx.next() => {
                let msg = match frame {
                    Some(Ok(m)) => m,
                    Some(Err(_)) => return Err("ws read error awaiting subscribe ack"),
                    None => return Err("ws closed before subscribe ack"),
                };
                match msg {
                    WsMessage::Text(text) => {
                        if let Some(ack) = parse_ws_subscribe_ack(text.as_str(), 1) {
                            break ack?;
                        }
                    }
                    WsMessage::Ping(payload) => {
                        tokio::time::timeout(WS_RPC_WRITE_TIMEOUT, ws_tx.send(WsMessage::Pong(payload)))
                            .await
                            .map_err(|_| "ws pong write timeout")?
                            .map_err(|_| "ws pong send failed")?;
                    }
                    WsMessage::Close(_) => return Err("ws closed before subscribe ack"),
                    _ => {}
                }
            }
        }
    };
    *session_acked = true;

    // Interleave incremental HTTP catch-up with live WS reads and heartbeats until
    // the contiguous cursor reaches head, retrying automatically on transient RPC errors.
    let mut catchup_complete = false;
    let mut catchup_interval = tokio::time::interval(Duration::from_millis(config.indexer_poll_ms));
    catchup_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    let mut ping_interval = tokio::time::interval(WS_RPC_PING_INTERVAL);
    ping_interval.tick().await;
    // Independent read deadline: refreshed ONLY on inbound frames, never on outgoing pings.
    let read_deadline = tokio::time::sleep(WS_RPC_READ_TIMEOUT);
    tokio::pin!(read_deadline);

    loop {
        tokio::select! {
            _ = &mut read_deadline => {
                return Err("ws read idle timeout");
            }
            _ = ping_interval.tick() => {
                tokio::time::timeout(WS_RPC_WRITE_TIMEOUT, ws_tx.send(WsMessage::Ping(Vec::new())))
                    .await
                    .map_err(|_| "ws ping write timeout")?
                    .map_err(|_| "ws ping send failed")?;
            }
            _ = catchup_interval.tick(), if !catchup_complete => {
                if matches!(
                    http_catchup_once(
                        client, config, addresses, topics, hub, metrics, dedup, next_block,
                    )
                    .await,
                    HttpCatchupOutcome::CaughtUp
                ) {
                    catchup_complete = true;
                }
            }
            frame = ws_rx.next() => {
                let msg = match frame {
                    Some(Ok(m)) => m,
                    Some(Err(_)) => return Err("ws read error"),
                    None => return Err("ws closed by peer"),
                };
                read_deadline
                    .as_mut()
                    .reset(tokio::time::Instant::now() + WS_RPC_READ_TIMEOUT);
                match msg {
                    WsMessage::Text(text) => {
                        if let Some(raw_log) = parse_ws_subscription_log_for_sub(
                            text.as_str(),
                            Some(subscription_id.as_str()),
                        ) {
                            let is_new = log_dedup_key(&raw_log)
                                .map(|k| dedup.mark_if_new(k))
                                .unwrap_or(true);
                            if !is_new {
                                continue;
                            }
                            if let Some(event) = decode_payment_log(&raw_log, config.monad_chain_id) {
                                let blk = event.block_number;
                                metrics.indexer_head_block.fetch_max(blk, Ordering::Relaxed);
                                // Only advance the contiguous cursor when HTTP catch-up completed
                                // for this live session, and stop at `blk` (never `blk + 1`) so a
                                // mid-block disconnect re-scans `blk` and deduplicates safely.
                                if catchup_complete {
                                    *next_block = Some(next_block.map_or(blk, |cur| cur.max(blk)));
                                }
                                metrics.indexer_logs_processed.fetch_add(1, Ordering::Relaxed);
                                metrics.indexer_ws_events.fetch_add(1, Ordering::Relaxed);
                                hub.publish(event);
                            }
                        }
                    }
                    WsMessage::Ping(payload) => {
                        tokio::time::timeout(WS_RPC_WRITE_TIMEOUT, ws_tx.send(WsMessage::Pong(payload)))
                            .await
                            .map_err(|_| "ws pong write timeout")?
                            .map_err(|_| "ws pong send failed")?;
                    }
                    WsMessage::Close(_) => return Err("ws close frame received"),
                    _ => {}
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_http_poll_loop(
    client: &reqwest::Client,
    config: &GatewayConfig,
    addresses: &[String],
    topics: &[String],
    hub: &PaymentHub,
    metrics: &GatewayMetrics,
    dedup: &mut LogDeduplicator,
) {
    let poll_interval = Duration::from_millis(config.indexer_poll_ms);
    let mut next_block: Option<u64> = None;

    loop {
        let _ = http_catchup_once(
            client,
            config,
            addresses,
            topics,
            hub,
            metrics,
            dedup,
            &mut next_block,
        )
        .await;
        tokio::time::sleep(poll_interval).await;
    }
}

/// Drain contiguous HTTP `eth_getLogs` batches up to the current chain head (bounded by
/// `MAX_HTTP_CATCHUP_BATCHES`). Returns `true` only when the cursor reached `head + 1`.
#[allow(clippy::too_many_arguments)]
async fn http_catchup_to_head(
    client: &reqwest::Client,
    config: &GatewayConfig,
    addresses: &[String],
    topics: &[String],
    hub: &PaymentHub,
    metrics: &GatewayMetrics,
    dedup: &mut LogDeduplicator,
    next_block: &mut Option<u64>,
) -> bool {
    for _ in 0..MAX_HTTP_CATCHUP_BATCHES {
        match http_catchup_once(
            client, config, addresses, topics, hub, metrics, dedup, next_block,
        )
        .await
        {
            HttpCatchupOutcome::CaughtUp => return true,
            HttpCatchupOutcome::MoreRemaining => continue,
            HttpCatchupOutcome::RpcError => return false,
        }
    }
    false
}

enum HttpCatchupOutcome {
    CaughtUp,
    MoreRemaining,
    RpcError,
}

#[allow(clippy::too_many_arguments)]
async fn http_catchup_once(
    client: &reqwest::Client,
    config: &GatewayConfig,
    addresses: &[String],
    topics: &[String],
    hub: &PaymentHub,
    metrics: &GatewayMetrics,
    dedup: &mut LogDeduplicator,
    next_block: &mut Option<u64>,
) -> HttpCatchupOutcome {
    match fetch_block_number(client, &config.monad_rpc_url).await {
        Ok(head) => {
            metrics
                .indexer_head_block
                .fetch_max(head, Ordering::Relaxed);
            let start = match *next_block {
                Some(b) => b,
                None => {
                    *next_block = Some(head);
                    return HttpCatchupOutcome::CaughtUp;
                }
            };

            if start <= head {
                let end = (start + MAX_LOG_BLOCK_RANGE - 1).min(head);
                match fetch_logs(client, &config.monad_rpc_url, addresses, topics, start, end).await
                {
                    Ok(logs) => {
                        for raw in logs {
                            let is_new = log_dedup_key(&raw)
                                .map(|k| dedup.mark_if_new(k))
                                .unwrap_or(true);
                            if !is_new {
                                continue;
                            }
                            if let Some(event) = decode_payment_log(&raw, config.monad_chain_id) {
                                metrics
                                    .indexer_logs_processed
                                    .fetch_add(1, Ordering::Relaxed);
                                hub.publish(event);
                            }
                        }
                        *next_block = Some(end + 1);
                        if end < head {
                            HttpCatchupOutcome::MoreRemaining
                        } else {
                            HttpCatchupOutcome::CaughtUp
                        }
                    }
                    Err(err) => {
                        metrics.indexer_rpc_errors.fetch_add(1, Ordering::Relaxed);
                        warn!(error = %err, from = start, to = end, "eth_getLogs failed");
                        HttpCatchupOutcome::RpcError
                    }
                }
            } else {
                HttpCatchupOutcome::CaughtUp
            }
        }
        Err(err) => {
            metrics.indexer_rpc_errors.fetch_add(1, Ordering::Relaxed);
            warn!(error = %err, "eth_blockNumber failed");
            HttpCatchupOutcome::RpcError
        }
    }
}

async fn fetch_block_number(client: &reqwest::Client, rpc_url: &str) -> Result<u64, String> {
    let body = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "eth_blockNumber",
        "params": []
    });
    let resp: JsonRpcResponse<String> = client
        .post(rpc_url)
        .json(&body)
        .send()
        .await
        .map_err(|e| sanitize_reqwest_error("eth_blockNumber", &e))?
        .json()
        .await
        .map_err(|_| "eth_blockNumber JSON decode failed".to_string())?;
    if resp.error.is_some() {
        return Err("eth_blockNumber returned JSON-RPC error".to_string());
    }
    let hex_num = resp
        .result
        .ok_or_else(|| "missing eth_blockNumber result".to_string())?;
    parse_hex_u64(&hex_num).ok_or_else(|| "invalid hex block number".to_string())
}

async fn fetch_logs(
    client: &reqwest::Client,
    rpc_url: &str,
    addresses: &[String],
    topics: &[String],
    from_block: u64,
    to_block: u64,
) -> Result<Vec<RawRpcLog>, String> {
    let body = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "eth_getLogs",
        "params": [{
            "address": addresses,
            "topics": [topics],
            "fromBlock": format!("0x{from_block:x}"),
            "toBlock": format!("0x{to_block:x}")
        }]
    });
    let resp: JsonRpcResponse<Vec<RawRpcLog>> = client
        .post(rpc_url)
        .json(&body)
        .send()
        .await
        .map_err(|e| sanitize_reqwest_error("eth_getLogs", &e))?
        .json()
        .await
        .map_err(|_| "eth_getLogs JSON decode failed".to_string())?;
    if resp.error.is_some() {
        return Err("eth_getLogs returned JSON-RPC error".to_string());
    }
    resp.result
        .ok_or_else(|| "missing eth_getLogs result".to_string())
}

fn sanitize_reqwest_error(method: &str, err: &reqwest::Error) -> String {
    if err.is_timeout() {
        format!("{method} request timed out")
    } else if let Some(status) = err.status() {
        format!("{method} HTTP error {}", status.as_u16())
    } else if err.is_connect() {
        format!("{method} connection error")
    } else {
        format!("{method} transport error")
    }
}
