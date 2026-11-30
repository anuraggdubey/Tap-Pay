use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tiny_keccak::{Hasher, Keccak};
use tokio::sync::broadcast::error::RecvError;
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;

use crate::cache::EdgeCache;
use crate::config::{is_valid_bytes32, is_valid_evm_address, GatewayConfig};
use crate::hub::{PaymentHub, PaymentLoggedEvent};
use crate::metrics::GatewayMetrics;
use crate::relayer::{PermitRelayRequest, RelayerPool};

const WS_PING_INTERVAL: Duration = Duration::from_secs(30);
const WS_IDLE_TIMEOUT: Duration = Duration::from_secs(75);
const MAX_AMOUNT_WEI_LEN: usize = 39;
const MAX_TOKEN_SYMBOL_LEN: usize = 16;

#[derive(Clone)]
pub struct AppState {
    pub config: GatewayConfig,
    pub hub: Arc<PaymentHub>,
    pub cache: Arc<EdgeCache>,
    pub relayer: Arc<RelayerPool>,
    pub metrics: Arc<GatewayMetrics>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HealthResponse {
    status: &'static str,
    chain_id: u64,
    active_ws_connections: u64,
    active_recipient_channels: usize,
    indexed_head_block: u64,
    relayer_shards: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WsSubscribeMessage {
    #[serde(rename = "type")]
    msg_type: String,
    chain_id: Option<u64>,
    address: Option<String>,
    session_id_hash: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimisticPushRequest {
    pub chain_id: u64,
    pub tx_hash: String,
    pub from: String,
    pub to: String,
    pub token: Option<String>,
    pub token_symbol: Option<String>,
    pub amount_wei: String,
    pub session_id_hash: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RpcTxLookupResponse {
    result: Option<RpcTxObject>,
    error: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RpcTxObject {
    from: Option<String>,
    to: Option<String>,
    value: Option<String>,
    input: Option<String>,
    chain_id: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
struct VerifiedRpcPayment {
    from: String,
    to: String,
    token: Option<String>,
    amount_wei: u128,
    session_id_hash: String,
}

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/metrics", get(metrics_handler))
        .route("/ws", get(ws_handler))
        .route("/v1/username/:handle", get(resolve_username_handler))
        .route("/v1/address/:address", get(reverse_resolve_handler))
        .route("/v1/relay/permit", post(relay_permit_handler))
        .route("/v1/tx/optimistic", post(optimistic_push_handler))
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

async fn health_handler(State(state): State<AppState>) -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        chain_id: state.config.monad_chain_id,
        active_ws_connections: state.metrics.ws_active_connections.load(Ordering::Relaxed),
        active_recipient_channels: state.hub.active_recipient_channels(),
        indexed_head_block: state.metrics.indexer_head_block.load(Ordering::Relaxed),
        relayer_shards: state.relayer.shard_count(),
    })
}

async fn metrics_handler(State(state): State<AppState>) -> impl IntoResponse {
    (
        StatusCode::OK,
        [(
            axum::http::header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        state.metrics.render_prometheus(),
    )
}

fn extract_client_key(
    headers: &HeaderMap,
    peer: Option<ConnectInfo<SocketAddr>>,
    trust_proxy_headers: bool,
) -> String {
    if trust_proxy_headers {
        if let Some(val) = headers
            .get("cf-connecting-ip")
            .and_then(|v| v.to_str().ok())
        {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        if let Some(val) = headers.get("x-real-ip").and_then(|v| v.to_str().ok()) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        if let Some(val) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
            if let Some(last) = val
                .rsplit(',')
                .next()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                return last.to_string();
            }
        }
    }
    peer.map(|ConnectInfo(addr)| addr.ip().to_string())
        .unwrap_or_else(|| "unknown".to_string())
}

async fn resolve_username_handler(
    State(state): State<AppState>,
    Path(handle): Path<String>,
    headers: HeaderMap,
    peer: Option<ConnectInfo<SocketAddr>>,
) -> impl IntoResponse {
    let client_key = extract_client_key(&headers, peer, state.config.trust_proxy_headers);
    if !state.cache.allow_request(&client_key).await {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(serde_json::json!({ "error": "Rate limit exceeded" })),
        );
    }

    match state.cache.resolve_username(&handle).await {
        Some(address) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "username": EdgeCache::normalize_username(&handle),
                "address": address
            })),
        ),
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Username not found" })),
        ),
    }
}

async fn reverse_resolve_handler(
    State(state): State<AppState>,
    Path(address): Path<String>,
    headers: HeaderMap,
    peer: Option<ConnectInfo<SocketAddr>>,
) -> impl IntoResponse {
    let client_key = extract_client_key(&headers, peer, state.config.trust_proxy_headers);
    if !state.cache.allow_request(&client_key).await {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(serde_json::json!({ "error": "Rate limit exceeded" })),
        );
    }

    if !is_valid_evm_address(&address) {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Invalid EVM address" })),
        );
    }

    match state.cache.reverse_resolve(&address).await {
        Some(username) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "address": address.to_lowercase(),
                "username": username
            })),
        ),
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Address has no registered username" })),
        ),
    }
}

async fn relay_permit_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: Option<ConnectInfo<SocketAddr>>,
    Json(payload): Json<PermitRelayRequest>,
) -> impl IntoResponse {
    let client_key = extract_client_key(&headers, peer, state.config.trust_proxy_headers);
    if !state.cache.allow_request(&client_key).await {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(serde_json::json!({ "error": "Rate limit exceeded" })),
        );
    }

    if !state.config.relayer_submission_enabled {
        return (
            StatusCode::NOT_IMPLEMENTED,
            Json(serde_json::json!({
                "error": "Gasless permit submission worker is not enabled on this gateway"
            })),
        );
    }

    match state.relayer.enqueue_permit_relay(&payload).await {
        Ok(receipt) => (
            StatusCode::ACCEPTED,
            Json(serde_json::to_value(receipt).unwrap_or_default()),
        ),
        Err(err) => {
            let status = if err.contains("retry shortly") {
                StatusCode::SERVICE_UNAVAILABLE
            } else if err.starts_with("Duplicate sessionIdHash") {
                StatusCode::CONFLICT
            } else {
                StatusCode::BAD_REQUEST
            };
            (status, Json(serde_json::json!({ "error": err })))
        }
    }
}

async fn optimistic_push_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: Option<ConnectInfo<SocketAddr>>,
    Json(payload): Json<OptimisticPushRequest>,
) -> impl IntoResponse {
    let client_key = extract_client_key(&headers, peer, state.config.trust_proxy_headers);
    if !state.cache.allow_request(&client_key).await {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(serde_json::json!({ "error": "Rate limit exceeded" })),
        );
    }

    if !state.config.optimistic_push_enabled {
        return (
            StatusCode::NOT_IMPLEMENTED,
            Json(serde_json::json!({
                "error": "Two-stage optimistic push is not enabled on this gateway"
            })),
        );
    }

    if payload.chain_id != state.config.monad_chain_id {
        state
            .metrics
            .optimistic_pushes_rejected
            .fetch_add(1, Ordering::Relaxed);
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Unsupported chainId" })),
        );
    }

    if !is_valid_bytes32(&payload.tx_hash) {
        state
            .metrics
            .optimistic_pushes_rejected
            .fetch_add(1, Ordering::Relaxed);
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Invalid txHash" })),
        );
    }

    if !is_valid_evm_address(&payload.from) || !is_valid_evm_address(&payload.to) {
        state
            .metrics
            .optimistic_pushes_rejected
            .fetch_add(1, Ordering::Relaxed);
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Invalid from or to address" })),
        );
    }

    let from_norm = payload.from.trim().to_lowercase();
    let to_norm = payload.to.trim().to_lowercase();
    if from_norm == to_norm {
        state
            .metrics
            .optimistic_pushes_rejected
            .fetch_add(1, Ordering::Relaxed);
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Self-payment is not allowed" })),
        );
    }

    let token_norm = match payload.token.as_deref() {
        Some(t) if !is_valid_evm_address(t) => {
            state
                .metrics
                .optimistic_pushes_rejected
                .fetch_add(1, Ordering::Relaxed);
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Invalid token address" })),
            );
        }
        Some(t) => Some(t.trim().to_lowercase()),
        None => None,
    };

    let token_symbol_norm = match payload.token_symbol.as_deref() {
        Some(sym) => {
            let trimmed = sym.trim();
            if trimmed.is_empty()
                || trimmed.len() > MAX_TOKEN_SYMBOL_LEN
                || !trimmed.bytes().all(|b| b.is_ascii_alphanumeric())
            {
                state
                    .metrics
                    .optimistic_pushes_rejected
                    .fetch_add(1, Ordering::Relaxed);
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "error": "Invalid tokenSymbol" })),
                );
            }
            Some(trimmed.to_ascii_uppercase())
        }
        None => None,
    };

    let session_norm = match payload.session_id_hash.as_deref() {
        Some(s) if !is_valid_bytes32(s) => {
            state
                .metrics
                .optimistic_pushes_rejected
                .fetch_add(1, Ordering::Relaxed);
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Invalid sessionIdHash" })),
            );
        }
        Some(s) => Some(s.trim().to_lowercase()),
        None => None,
    };

    if payload.amount_wei.is_empty()
        || payload.amount_wei.len() > MAX_AMOUNT_WEI_LEN
        || !payload.amount_wei.bytes().all(|b| b.is_ascii_digit())
    {
        state
            .metrics
            .optimistic_pushes_rejected
            .fetch_add(1, Ordering::Relaxed);
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Invalid amountWei" })),
        );
    }

    let amount = match payload.amount_wei.parse::<u128>() {
        Ok(v) if v > 0 => v,
        _ => {
            state
                .metrics
                .optimistic_pushes_rejected
                .fetch_add(1, Ordering::Relaxed);
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Invalid amountWei" })),
            );
        }
    };

    if amount > state.config.optimistic_max_amount_wei {
        state
            .metrics
            .optimistic_pushes_rejected
            .fetch_add(1, Ordering::Relaxed);
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "error": "Amount exceeds optimistic confirmation cap; await on-chain finality"
            })),
        );
    }

    let tx_hash_norm = payload.tx_hash.trim().to_lowercase();
    if state.hub.is_optimistic_tx_seen(&tx_hash_norm) {
        return (
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": "Optimistic push already processed for txHash" })),
        );
    }

    let verified = match verify_tx_on_monad_rpc(
        &state.config,
        &tx_hash_norm,
        &from_norm,
        &to_norm,
        token_norm.as_deref(),
        amount,
        session_norm.as_deref(),
    )
    .await
    {
        Ok(Some(v)) => v,
        Ok(None) => {
            state
                .metrics
                .optimistic_pushes_rejected
                .fetch_add(1, Ordering::Relaxed);
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(serde_json::json!({
                    "error": "Transaction not found on Monad RPC or payment fields do not match ledger calldata"
                })),
            );
        }
        Err(_) => {
            state
                .metrics
                .optimistic_pushes_rejected
                .fetch_add(1, Ordering::Relaxed);
            return (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({ "error": "Failed to verify transaction on Monad RPC" })),
            );
        }
    };

    if !state.hub.try_mark_optimistic_tx(&tx_hash_norm) {
        return (
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": "Optimistic push already processed for txHash" })),
        );
    }

    let event = PaymentLoggedEvent::optimistic(
        payload.chain_id,
        verified.from,
        verified.to,
        verified.token,
        token_symbol_norm,
        verified.amount_wei.to_string(),
        Some(verified.session_id_hash),
        tx_hash_norm,
    );
    let delivered = state.hub.publish(event);
    state
        .metrics
        .optimistic_pushes_accepted
        .fetch_add(1, Ordering::Relaxed);

    (
        StatusCode::ACCEPTED,
        Json(serde_json::json!({
            "status": "pushed",
            "delivered": delivered,
            "finalized": false
        })),
    )
}

fn rpc_http_client() -> Result<&'static reqwest::Client, &'static str> {
    static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(3))
                .pool_max_idle_per_host(64)
                .build()
                .ok()
        })
        .as_ref()
        .ok_or("http client build error")
}

fn function_selector(signature: &str) -> [u8; 4] {
    let mut keccak = Keccak::v256();
    let mut out = [0u8; 32];
    keccak.update(signature.as_bytes());
    keccak.finalize(&mut out);
    [out[0], out[1], out[2], out[3]]
}

fn parse_hex_u128(hex_str: &str) -> Option<u128> {
    let clean = hex_str
        .strip_prefix("0x")
        .or_else(|| hex_str.strip_prefix("0X"))
        .unwrap_or(hex_str);
    if clean.is_empty() || clean.len() > 32 {
        return None;
    }
    u128::from_str_radix(clean, 16).ok()
}

fn decode_abi_address(word: &[u8]) -> Option<String> {
    if word.len() != 32 || !word[0..12].iter().all(|&b| b == 0) {
        return None;
    }
    Some(format!("0x{}", hex::encode(&word[12..32])))
}

fn decode_abi_u128(word: &[u8]) -> Option<u128> {
    if word.len() != 32 || !word[0..16].iter().all(|&b| b == 0) {
        return None;
    }
    let mut buf = [0u8; 16];
    buf.copy_from_slice(&word[16..32]);
    Some(u128::from_be_bytes(buf))
}

fn decode_abi_bytes32(word: &[u8]) -> Option<String> {
    if word.len() != 32 {
        return None;
    }
    Some(format!("0x{}", hex::encode(word)))
}

/// Decode and validate a TapPayLedger or MultiTokenLedger payment call directly from the
/// Monad RPC transaction object so callers cannot forge recipient, token, amount, or session.
fn decode_ledger_tx_payment(
    tx: &RpcTxObject,
    config: &GatewayConfig,
) -> Option<VerifiedRpcPayment> {
    if let Some(chain_hex) = tx.chain_id.as_deref() {
        let tx_chain = parse_hex_u128(chain_hex)?;
        if tx_chain != u128::from(config.monad_chain_id) {
            return None;
        }
    }

    let rpc_from = tx.from.as_deref()?;
    let rpc_to = tx.to.as_deref()?;
    if !is_valid_evm_address(rpc_from) || !is_valid_evm_address(rpc_to) {
        return None;
    }
    let from = rpc_from.trim().to_lowercase();
    let contract = rpc_to.trim().to_lowercase();

    let is_tappay_ledger = config
        .tappay_ledger_address
        .as_deref()
        .is_some_and(|a| a.eq_ignore_ascii_case(&contract));
    let is_multi_ledger = config
        .multi_token_ledger_address
        .as_deref()
        .is_some_and(|a| a.eq_ignore_ascii_case(&contract));
    if !is_tappay_ledger && !is_multi_ledger {
        return None;
    }

    let input_raw = tx.input.as_deref()?;
    let input_hex = input_raw
        .strip_prefix("0x")
        .or_else(|| input_raw.strip_prefix("0X"))?;
    let input = hex::decode(input_hex).ok()?;
    if input.len() < 4 {
        return None;
    }
    let selector: [u8; 4] = [input[0], input[1], input[2], input[3]];
    let args = &input[4..];

    let sel_pay_native_2 = function_selector("payWithLog(address,bytes32)");
    let sel_pay_native_3 = function_selector("payWithLog(address,bytes32,uint256)");
    let sel_pay_erc20 = function_selector("payERC20WithLog(address,address,uint256,bytes32)");
    let sel_pay_erc20_permit = function_selector(
        "payERC20WithPermit(address,address,uint256,bytes32,uint256,uint8,bytes32,bytes32)",
    );

    if selector == sel_pay_native_2 && (is_tappay_ledger || is_multi_ledger) && args.len() == 64 {
        let to = decode_abi_address(&args[0..32])?;
        let session_id_hash = decode_abi_bytes32(&args[32..64])?;
        let amount_wei = parse_hex_u128(tx.value.as_deref()?)?;
        if amount_wei == 0 || from == to {
            return None;
        }
        return Some(VerifiedRpcPayment {
            from,
            to,
            token: None,
            amount_wei,
            session_id_hash,
        });
    }

    if selector == sel_pay_native_3 && is_tappay_ledger && args.len() == 96 {
        let to = decode_abi_address(&args[0..32])?;
        let session_id_hash = decode_abi_bytes32(&args[32..64])?;
        let amount_wei = parse_hex_u128(tx.value.as_deref()?)?;
        if amount_wei == 0 || from == to {
            return None;
        }
        return Some(VerifiedRpcPayment {
            from,
            to,
            token: None,
            amount_wei,
            session_id_hash,
        });
    }

    if (selector == sel_pay_erc20 && args.len() == 128
        || selector == sel_pay_erc20_permit && args.len() == 256)
        && is_multi_ledger
    {
        let token = decode_abi_address(&args[0..32])?;
        let to = decode_abi_address(&args[32..64])?;
        let amount_wei = decode_abi_u128(&args[64..96])?;
        let session_id_hash = decode_abi_bytes32(&args[96..128])?;
        if amount_wei == 0 || from == to || token == "0x0000000000000000000000000000000000000000" {
            return None;
        }
        return Some(VerifiedRpcPayment {
            from,
            to,
            token: Some(token),
            amount_wei,
            session_id_hash,
        });
    }

    None
}

/// Authoritatively verify that `tx_hash` is known to the configured Monad RPC node
/// AND that its contract target, sender, recipient, token, amount, and sessionIdHash
/// all match the claimed optimistic push payload.
async fn verify_tx_on_monad_rpc(
    config: &GatewayConfig,
    tx_hash: &str,
    expected_from: &str,
    expected_to: &str,
    expected_token: Option<&str>,
    expected_amount: u128,
    expected_session: Option<&str>,
) -> Result<Option<VerifiedRpcPayment>, &'static str> {
    let client = rpc_http_client()?;
    let body = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "eth_getTransactionByHash",
        "params": [tx_hash]
    });
    let resp: RpcTxLookupResponse = client
        .post(&config.monad_rpc_url)
        .json(&body)
        .send()
        .await
        .map_err(|_| "rpc request failed")?
        .json()
        .await
        .map_err(|_| "rpc json decode failed")?;
    if resp.error.is_some() {
        return Err("rpc returned error");
    }
    let Some(tx) = resp.result else {
        return Ok(None);
    };
    let Some(verified) = decode_ledger_tx_payment(&tx, config) else {
        return Ok(None);
    };
    let matches_sender = verified.from == expected_from;
    let matches_recipient = verified.to == expected_to;
    let matches_token = verified.token.as_deref() == expected_token;
    let matches_amount = verified.amount_wei == expected_amount;
    let matches_session = expected_session.is_none_or(|s| s == verified.session_id_hash);
    if matches_sender && matches_recipient && matches_token && matches_amount && matches_session {
        Ok(Some(verified))
    } else {
        Ok(None)
    }
}

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws_connection(socket, state))
}

async fn handle_ws_connection(socket: WebSocket, state: AppState) {
    state
        .metrics
        .ws_active_connections
        .fetch_add(1, Ordering::Relaxed);

    let (mut ws_tx, mut ws_rx) = socket.split();
    let mut subscribed_address: Option<String> = None;
    let mut session_filter: Option<String> = None;
    let mut rx_channel: Option<tokio::sync::broadcast::Receiver<crate::hub::PaymentLoggedEvent>> =
        None;
    let mut ping_ticker = tokio::time::interval(WS_PING_INTERVAL);
    ping_ticker.tick().await;
    let mut last_activity = Instant::now();

    loop {
        tokio::select! {
            _ = ping_ticker.tick() => {
                if last_activity.elapsed() > WS_IDLE_TIMEOUT {
                    break;
                }
                if ws_tx.send(Message::Ping(Vec::new())).await.is_err() {
                    break;
                }
            }
            incoming = ws_rx.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        last_activity = Instant::now();
                        if let Ok(cmd) = serde_json::from_str::<WsSubscribeMessage>(&text) {
                            if cmd.msg_type == "ping" {
                                let _ = ws_tx.send(Message::Text(r#"{"type":"pong"}"#.to_string())).await;
                                continue;
                            }
                            if cmd.msg_type == "subscribe" {
                                let chain_ok = cmd.chain_id.is_none_or(|c| c == state.config.monad_chain_id);
                                if let (true, Some(addr)) = (chain_ok, cmd.address.as_deref()) {
                                    if is_valid_evm_address(addr) {
                                        if let Some(prev) = subscribed_address.take() {
                                            drop(rx_channel.take());
                                            state.hub.cleanup_if_empty(&prev);
                                        }
                                        let norm = addr.to_lowercase();
                                        rx_channel = Some(state.hub.subscribe(&norm));
                                        subscribed_address = Some(norm);
                                        session_filter = cmd.session_id_hash.map(|s| s.to_lowercase());
                                        let _ = ws_tx.send(Message::Text(r#"{"type":"subscribed"}"#.to_string())).await;
                                    }
                                }
                            }
                        }
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        last_activity = Instant::now();
                        if ws_tx.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Pong(_))) => {
                        last_activity = Instant::now();
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
            event = async {
                match rx_channel.as_mut() {
                    Some(rx) => rx.recv().await,
                    None => std::future::pending().await,
                }
            } => {
                match event {
                    Ok(ev) => {
                        if let Some(expected) = &session_filter {
                            if ev.session_id_hash.as_deref().map(|s| s.to_lowercase()).as_deref() != Some(expected.as_str()) {
                                continue;
                            }
                        }
                        if let Ok(json) = serde_json::to_string(&ev) {
                            if ws_tx.send(Message::Text(json)).await.is_err() {
                                break;
                            }
                        }
                    }
                    Err(RecvError::Lagged(_)) => continue,
                    Err(RecvError::Closed) => break,
                }
            }
        }
    }

    drop(rx_channel);
    if let Some(addr) = subscribed_address {
        state.hub.cleanup_if_empty(&addr);
    }
    state
        .metrics
        .ws_active_connections
        .fetch_sub(1, Ordering::Relaxed);
}
