use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::routing::post;
use axum::{Json, Router};
use tower::ServiceExt;

use tappay_gateway::cache::EdgeCache;
use tappay_gateway::config::{is_allowed_ws_url, GatewayConfig, DEFAULT_OPTIMISTIC_MAX_AMOUNT_WEI};
use tappay_gateway::hub::{PaymentHub, PaymentLoggedEvent};
use tappay_gateway::indexer::{
    decode_payment_log, log_dedup_key, parse_ws_subscribe_ack, parse_ws_subscription_log,
    parse_ws_subscription_log_for_sub, topic_hash, LogDeduplicator, RawRpcLog,
};
use tappay_gateway::metrics::GatewayMetrics;
use tappay_gateway::relayer::{PermitRelayRequest, RelayerPool};
use tappay_gateway::routes::{build_router, AppState};

const ADDR_A: &str = "0x1111111111111111111111111111111111111111";
const ADDR_B: &str = "0x2222222222222222222222222222222222222222";
const TOKEN_AUSD: &str = "0x3333333333333333333333333333333333333333";
const SHARD_1: &str = "0x4444444444444444444444444444444444444444";
const SHARD_2: &str = "0x5555555555555555555555555555555555555555";

fn test_config(rate_limit: u32) -> GatewayConfig {
    GatewayConfig {
        port: 0,
        monad_rpc_url: "https://rpc.monad.xyz".to_string(),
        monad_ws_rpc_url: None,
        monad_chain_id: 143,
        tappay_ledger_address: None,
        multi_token_ledger_address: None,
        indexer_poll_ms: 400,
        redis_url: None,
        supabase_url: None,
        supabase_anon_key: None,
        rate_limit_per_min: rate_limit,
        trust_proxy_headers: false,
        relayer_shard_addresses: vec![SHARD_1.to_string(), SHARD_2.to_string()],
        relayer_submission_enabled: false,
        optimistic_push_enabled: false,
        optimistic_max_amount_wei: DEFAULT_OPTIMISTIC_MAX_AMOUNT_WEI,
    }
}

fn pad_address_topic(addr: &str) -> String {
    let clean = addr.strip_prefix("0x").unwrap_or(addr);
    format!("0x{:0>64}", clean)
}

#[tokio::test]
async fn hub_fans_out_events_and_cleans_up_empty_channels() {
    let metrics = Arc::new(GatewayMetrics::new());
    let hub = PaymentHub::new(Arc::clone(&metrics));

    let mut rx1 = hub.subscribe(ADDR_B);
    let mut rx2 = hub.subscribe(&ADDR_B.to_uppercase());
    assert_eq!(hub.active_recipient_channels(), 1);

    let event = PaymentLoggedEvent::new(
        143,
        ADDR_A.to_string(),
        ADDR_B.to_string(),
        None,
        Some("MON".to_string()),
        "1000000000000000000".to_string(),
        Some(format!("0x{}", "aa".repeat(32))),
        format!("0x{}", "bb".repeat(32)),
        42,
    );

    let delivered = hub.publish(event.clone());
    assert_eq!(delivered, 2);
    assert_eq!(rx1.recv().await.unwrap(), event);
    assert_eq!(rx2.recv().await.unwrap(), event);

    drop(rx1);
    drop(rx2);
    hub.cleanup_if_empty(ADDR_B);
    assert_eq!(hub.active_recipient_channels(), 0);
}

#[test]
fn indexer_decodes_tappay_and_multitoken_logs() {
    let session = "cc".repeat(32);
    let amount_hex = format!("{:064x}", 25_000_000u128);
    let ts_hex = format!("{:064x}", 1_700_000_000u64);

    let tappay_log = RawRpcLog {
        address: ADDR_A.to_string(),
        topics: vec![
            topic_hash("PaymentLogged(address,address,uint256,bytes32,uint256)"),
            pad_address_topic(ADDR_A),
            pad_address_topic(ADDR_B),
        ],
        data: format!("0x{amount_hex}{session}{ts_hex}"),
        transaction_hash: Some(format!("0x{}", "11".repeat(32))),
        block_number: Some("0x2a".to_string()),
        log_index: Some("0x0".to_string()),
        removed: Some(false),
    };

    let decoded_mon = decode_payment_log(&tappay_log, 143).expect("should decode TapPayLedger log");
    assert_eq!(decoded_mon.from, ADDR_A);
    assert_eq!(decoded_mon.to, ADDR_B);
    assert_eq!(decoded_mon.token_symbol.as_deref(), Some("MON"));
    assert_eq!(decoded_mon.amount_wei, "25000000");
    assert_eq!(decoded_mon.block_number, 42);

    let multi_log = RawRpcLog {
        address: ADDR_A.to_string(),
        topics: vec![
            topic_hash("PaymentLogged(address,address,address,uint256,bytes32)"),
            pad_address_topic(ADDR_A),
            pad_address_topic(ADDR_B),
            pad_address_topic(TOKEN_AUSD),
        ],
        data: format!("0x{amount_hex}{session}"),
        transaction_hash: Some(format!("0x{}", "22".repeat(32))),
        block_number: Some("0x64".to_string()),
        log_index: Some("0x1".to_string()),
        removed: Some(false),
    };

    let decoded_erc20 =
        decode_payment_log(&multi_log, 143).expect("should decode MultiTokenLedger log");
    assert_eq!(decoded_erc20.token.as_deref(), Some(TOKEN_AUSD));
    assert_eq!(decoded_erc20.amount_wei, "25000000");
    assert_eq!(decoded_erc20.block_number, 100);
}

#[tokio::test]
async fn relayer_pool_shards_nonces_and_rejects_invalid_permits() {
    let metrics = Arc::new(GatewayMetrics::new());
    let pool = RelayerPool::new(143, vec![SHARD_1.to_string(), SHARD_2.to_string()], metrics);

    let future_deadline = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 600;

    let valid_req = PermitRelayRequest {
        chain_id: 143,
        token: TOKEN_AUSD.to_string(),
        from: SHARD_1.to_string(),
        to: ADDR_B.to_string(),
        amount_wei: "5000000".to_string(),
        session_id_hash: format!("0x{}", "dd".repeat(32)),
        deadline: future_deadline,
        v: 27,
        r: format!("0x{}", "12".repeat(32)),
        s: format!("0x{}", "34".repeat(32)),
    };

    let r1 = pool.enqueue_permit_relay(&valid_req).await.unwrap();
    let mut valid_req_2 = valid_req.clone();
    valid_req_2.from = SHARD_2.to_string();
    valid_req_2.session_id_hash = format!("0x{}", "de".repeat(32));
    let r2 = pool.enqueue_permit_relay(&valid_req_2).await.unwrap();
    let mut valid_req_3 = valid_req.clone();
    valid_req_3.session_id_hash = format!("0x{}", "df".repeat(32));
    let r3 = pool.enqueue_permit_relay(&valid_req_3).await.unwrap();

    assert_eq!(r1.relayer_shard, SHARD_1);
    assert_eq!(r1.queue_sequence, 0);
    assert_eq!(r2.relayer_shard, SHARD_2);
    assert_eq!(r2.queue_sequence, 0);
    assert_eq!(r3.relayer_shard, SHARD_1);
    assert_eq!(r3.queue_sequence, 1);
    assert_eq!(pool.pending_count().await, 3);
    assert_eq!(pool.pop_next_for_shard(0).await.unwrap().queue_sequence, 0);
    assert_eq!(pool.pending_count().await, 2);

    let mut third_party = valid_req.clone();
    third_party.from = ADDR_A.to_string();
    third_party.session_id_hash = format!("0x{}", "e0".repeat(32));
    assert!(pool.enqueue_permit_relay(&third_party).await.is_err());

    let mut expired = valid_req.clone();
    expired.deadline = 1;
    assert!(pool.enqueue_permit_relay(&expired).await.is_err());

    let mut self_pay = valid_req.clone();
    self_pay.to = SHARD_1.to_string();
    assert!(pool.enqueue_permit_relay(&self_pay).await.is_err());

    let mut oversized_amount = valid_req;
    oversized_amount.amount_wei = format!("{}1", "0".repeat(100));
    assert!(pool.enqueue_permit_relay(&oversized_amount).await.is_err());
}

#[tokio::test]
async fn edge_cache_eviction_at_capacity_does_not_deadlock() {
    let config = test_config(5);
    let metrics = Arc::new(GatewayMetrics::new());
    let cache = EdgeCache::new(&config, metrics)
        .await
        .with_capacity_limits(2, 2);

    cache.put_username("user1", Some(ADDR_A)).await;
    cache.put_username("user2", Some(ADDR_B)).await;
    // Third live insert forces eviction on a full DashMap — must not deadlock.
    cache.put_username("user3", Some(ADDR_A)).await;
    assert_eq!(
        cache.resolve_username("user3").await.as_deref(),
        Some(ADDR_A)
    );

    assert!(cache.allow_request("ip-1").await);
    assert!(cache.allow_request("ip-2").await);
    // Third distinct live IP forces rate-bucket eviction — must not deadlock.
    assert!(cache.allow_request("ip-3").await);
}

#[tokio::test]
async fn http_routes_serve_health_metrics_cached_usernames_and_rate_limits() {
    let config = test_config(3);
    let metrics = Arc::new(GatewayMetrics::new());
    let hub = Arc::new(PaymentHub::new(Arc::clone(&metrics)));
    let cache = Arc::new(EdgeCache::new(&config, Arc::clone(&metrics)).await);
    let relayer = Arc::new(RelayerPool::new(
        config.monad_chain_id,
        config.relayer_shard_addresses.clone(),
        Arc::clone(&metrics),
    ));

    cache.put_username("Al1ce", Some(ADDR_A)).await;
    cache.put_reverse(ADDR_A, Some("allce")).await;

    let app = build_router(AppState {
        config,
        hub,
        cache,
        relayer,
        metrics,
    });

    // 1. Health endpoint
    let health = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/health")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(health.status(), StatusCode::OK);

    // 2. Cached username lookup (normalized Al1ce -> allce)
    let lookup = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/username/allce")
                .header("x-real-ip", "203.0.113.10")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(lookup.status(), StatusCode::OK);

    // 3. Cached reverse lookup
    let reverse = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/v1/address/{ADDR_A}"))
                .header("x-real-ip", "203.0.113.10")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(reverse.status(), StatusCode::OK);

    // 4. Third request within limit -> 404 (unknown handle)
    let miss = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/username/nobody")
                .header("x-real-ip", "203.0.113.10")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(miss.status(), StatusCode::NOT_FOUND);

    // 5. Fourth request exceeds rate_limit_per_min=3 -> 429 even with spoofed x-real-ip
    //    because trust_proxy_headers is false by default.
    let limited = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/username/allce")
                .header("x-real-ip", "198.51.100.99")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(limited.status(), StatusCode::TOO_MANY_REQUESTS);

    // 6. Prometheus metrics endpoint
    let prom = app
        .oneshot(
            Request::builder()
                .uri("/metrics")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(prom.status(), StatusCode::OK);
}

#[tokio::test]
async fn relay_permit_endpoint_returns_501_until_submission_worker_is_enabled() {
    let config = test_config(10);
    let metrics = Arc::new(GatewayMetrics::new());
    let hub = Arc::new(PaymentHub::new(Arc::clone(&metrics)));
    let cache = Arc::new(EdgeCache::new(&config, Arc::clone(&metrics)).await);
    let relayer = Arc::new(RelayerPool::new(
        config.monad_chain_id,
        config.relayer_shard_addresses.clone(),
        Arc::clone(&metrics),
    ));

    let app = build_router(AppState {
        config,
        hub,
        cache,
        relayer,
        metrics,
    });

    let future_deadline = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 600;
    let body = serde_json::json!({
        "chainId": 143,
        "token": TOKEN_AUSD,
        "from": ADDR_A,
        "to": ADDR_B,
        "amountWei": "5000000",
        "sessionIdHash": format!("0x{}", "dd".repeat(32)),
        "deadline": future_deadline,
        "v": 27,
        "r": format!("0x{}", "12".repeat(32)),
        "s": format!("0x{}", "34".repeat(32)),
    });

    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/relay/permit")
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_IMPLEMENTED);
}

#[test]
fn ws_url_validation_and_subscription_log_deduplication() {
    assert!(is_allowed_ws_url("wss://monad-mainnet.example.com/ws"));
    assert!(is_allowed_ws_url("ws://127.0.0.1:8546"));
    assert!(is_allowed_ws_url("ws://localhost:8546/ws"));
    assert!(!is_allowed_ws_url("ws://rpc.monad.xyz"));
    assert!(!is_allowed_ws_url("ws://localhost.evil.com/ws"));
    assert!(!is_allowed_ws_url("https://rpc.monad.xyz"));

    let session = "ee".repeat(32);
    let amount_hex = format!("{:064x}", 12_500_000u128);
    let tx_hash = format!("0x{}", "99".repeat(32));
    let ws_frame = serde_json::json!({
        "jsonrpc": "2.0",
        "method": "eth_subscription",
        "params": {
            "subscription": "0xsub1",
            "result": {
                "address": ADDR_A,
                "topics": [
                    topic_hash("PaymentLogged(address,address,address,uint256,bytes32)"),
                    pad_address_topic(ADDR_A),
                    pad_address_topic(ADDR_B),
                    pad_address_topic(TOKEN_AUSD)
                ],
                "data": format!("0x{amount_hex}{session}"),
                "transactionHash": tx_hash,
                "blockNumber": "0x100",
                "logIndex": "0x2",
                "removed": false
            }
        }
    })
    .to_string();

    let raw = parse_ws_subscription_log(&ws_frame).expect("should parse eth_subscription log");
    let decoded = decode_payment_log(&raw, 143).expect("should decode WS PaymentLogged");
    assert_eq!(decoded.amount_wei, "12500000");
    assert_eq!(decoded.block_number, 256);

    // Subscription ID matching & ack parsing
    assert!(parse_ws_subscription_log_for_sub(&ws_frame, Some("0xsub1")).is_some());
    assert!(parse_ws_subscription_log_for_sub(&ws_frame, Some("0xother")).is_none());
    assert_eq!(
        parse_ws_subscribe_ack(r#"{"jsonrpc":"2.0","id":1,"result":"0xsub1"}"#, 1),
        Some(Ok("0xsub1".to_string()))
    );
    assert!(matches!(
        parse_ws_subscribe_ack(
            r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"unsupported"}}"#,
            1
        ),
        Some(Err(_))
    ));
    assert!(parse_ws_subscribe_ack(r#"{"jsonrpc":"2.0","id":2,"result":"0xsub1"}"#, 1).is_none());

    // Removed/reorged logs must be ignored
    let removed_frame = ws_frame.replace("\"removed\":false", "\"removed\":true");
    assert!(parse_ws_subscription_log(&removed_frame).is_none());

    // Bounded FIFO deduplicator prevents duplicate delivery across WS + HTTP catch-up
    let mut dedup = LogDeduplicator::new(2);
    let key = log_dedup_key(&raw).expect("dedup key");
    assert!(dedup.mark_if_new(key.clone()));
    assert!(!dedup.mark_if_new(key));
    assert!(dedup.mark_if_new("tx2:0x0".to_string()));
    assert!(dedup.mark_if_new("tx3:0x0".to_string()));
    assert_eq!(dedup.len(), 2);
}

#[tokio::test]
async fn optimistic_push_validates_cap_verifies_rpc_and_fans_out_stage1_event() {
    let valid_tx = format!("0x{}", "aa".repeat(32));
    let unknown_tx = format!("0x{}", "ff".repeat(32));
    let session_hex = "cc".repeat(32);
    let session_hash = format!("0x{session_hex}");
    let multi_ledger = "0x6666666666666666666666666666666666666666";

    // ABI-encode payERC20WithLog(TOKEN_AUSD, ADDR_B, 5_000_000, session_hash)
    let selector = &topic_hash("payERC20WithLog(address,address,uint256,bytes32)")[2..10];
    let word_token = &pad_address_topic(TOKEN_AUSD)[2..];
    let word_to = &pad_address_topic(ADDR_B)[2..];
    let word_amount = format!("{:064x}", 5_000_000u128);
    let calldata = format!("0x{selector}{word_token}{word_to}{word_amount}{session_hex}");

    let valid_tx_for_rpc = valid_tx.clone();
    let calldata_for_rpc = calldata.clone();

    // Start a local mock Monad JSON-RPC server answering eth_getTransactionByHash
    let mock_rpc = Router::new().route(
        "/",
        post(move |Json(req): Json<serde_json::Value>| {
            let expected_tx = valid_tx_for_rpc.clone();
            let tx_input = calldata_for_rpc.clone();
            async move {
                let requested = req["params"][0].as_str().unwrap_or_default().to_lowercase();
                if requested == expected_tx {
                    Json(serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": 1,
                        "result": {
                            "hash": expected_tx,
                            "chainId": "0x8f",
                            "from": ADDR_A,
                            "to": multi_ledger,
                            "value": "0x0",
                            "input": tx_input
                        }
                    }))
                } else {
                    Json(serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": 1,
                        "result": null
                    }))
                }
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let rpc_addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, mock_rpc).await.unwrap();
    });

    // 1. Disabled by default -> 501 Not Implemented
    let disabled_cfg = test_config(20);
    let metrics = Arc::new(GatewayMetrics::new());
    let hub = Arc::new(PaymentHub::new(Arc::clone(&metrics)));
    let cache = Arc::new(EdgeCache::new(&disabled_cfg, Arc::clone(&metrics)).await);
    let relayer = Arc::new(RelayerPool::new(
        143,
        disabled_cfg.relayer_shard_addresses.clone(),
        Arc::clone(&metrics),
    ));
    let disabled_app = build_router(AppState {
        config: disabled_cfg,
        hub,
        cache,
        relayer,
        metrics,
    });
    let payload = serde_json::json!({
        "chainId": 143,
        "txHash": valid_tx,
        "from": ADDR_A,
        "to": ADDR_B,
        "token": TOKEN_AUSD,
        "tokenSymbol": "AUSD",
        "amountWei": "5000000",
        "sessionIdHash": session_hash,
    });
    let resp = disabled_app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/tx/optimistic")
                .header("content-type", "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_IMPLEMENTED);

    // 2. Enabled with mock RPC -> verify cap rejection, forged-field rejection, RPC verification, WS fan-out, and dedup
    let mut cfg = test_config(50);
    cfg.monad_rpc_url = format!("http://{rpc_addr}/");
    cfg.multi_token_ledger_address = Some(multi_ledger.to_string());
    cfg.optimistic_push_enabled = true;
    cfg.optimistic_max_amount_wei = 20_000_000;

    let metrics = Arc::new(GatewayMetrics::new());
    let hub = Arc::new(PaymentHub::new(Arc::clone(&metrics)));
    let cache = Arc::new(EdgeCache::new(&cfg, Arc::clone(&metrics)).await);
    let relayer = Arc::new(RelayerPool::new(
        143,
        cfg.relayer_shard_addresses.clone(),
        Arc::clone(&metrics),
    ));
    let mut rx = hub.subscribe(ADDR_B);
    let app = build_router(AppState {
        config: cfg,
        hub,
        cache,
        relayer,
        metrics,
    });

    // Over cap -> 400 Bad Request
    let over_cap = serde_json::json!({
        "chainId": 143,
        "txHash": valid_tx,
        "from": ADDR_A,
        "to": ADDR_B,
        "token": TOKEN_AUSD,
        "amountWei": "25000000",
    });
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/tx/optimistic")
                .header("content-type", "application/json")
                .body(Body::from(over_cap.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    // Forged recipient / amount on a real txHash -> 422 Unprocessable Entity (and must NOT poison dedup cache)
    let forged_payload = serde_json::json!({
        "chainId": 143,
        "txHash": valid_tx,
        "from": ADDR_A,
        "to": SHARD_1,
        "token": TOKEN_AUSD,
        "tokenSymbol": "AUSD",
        "amountWei": "19000000",
        "sessionIdHash": session_hash,
    });
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/tx/optimistic")
                .header("content-type", "application/json")
                .body(Body::from(forged_payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNPROCESSABLE_ENTITY);

    // Unknown tx on RPC -> 422 Unprocessable Entity
    let unknown_payload = serde_json::json!({
        "chainId": 143,
        "txHash": unknown_tx,
        "from": ADDR_A,
        "to": ADDR_B,
        "token": TOKEN_AUSD,
        "amountWei": "5000000",
    });
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/tx/optimistic")
                .header("content-type", "application/json")
                .body(Body::from(unknown_payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNPROCESSABLE_ENTITY);

    // Valid tx verified on RPC (full calldata match) -> 202 Accepted + stage-1 WS event pushed
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/tx/optimistic")
                .header("content-type", "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);

    let pushed = rx
        .recv()
        .await
        .expect("receiver should receive stage-1 event");
    assert_eq!(pushed.event_type, "tx_pending_verified");
    assert_eq!(pushed.finalized, Some(false));
    assert_eq!(pushed.amount_wei, "5000000");
    assert_eq!(pushed.tx_hash, valid_tx);

    // Duplicate push for same txHash -> 409 Conflict
    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/tx/optimistic")
                .header("content-type", "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn relayer_worker_enforces_dedup_fail_closed_kms_nonce_reconciliation_and_retry() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tappay_gateway::relayer::{
        encode_pay_erc20_with_permit, process_next_shard_item, FailClosedKmsSigner, MockTestSigner,
        PermitRelayRequest, RelayerPool, SubmissionOutcome,
    };

    let metrics = Arc::new(GatewayMetrics::new());
    let pool = RelayerPool::new(143, vec![ADDR_A.to_string()], metrics.clone());

    let future_deadline = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 600;
    let session_1 = format!("0x{}", "11".repeat(32));
    let session_2 = format!("0x{}", "22".repeat(32));

    let req1 = PermitRelayRequest {
        chain_id: 143,
        token: TOKEN_AUSD.to_string(),
        from: ADDR_A.to_string(),
        to: ADDR_B.to_string(),
        amount_wei: "5000000".to_string(),
        session_id_hash: session_1.clone(),
        deadline: future_deadline,
        v: 27,
        r: format!("0x{}", "aa".repeat(32)),
        s: format!("0x{}", "bb".repeat(32)),
    };

    // ABI calldata encoding: 0x + 4-byte selector (8 hex) + 8 * 32-byte words (512 hex) = 522 chars
    let calldata = encode_pay_erc20_with_permit(&req1).expect("calldata should encode");
    assert_eq!(calldata.len(), 2 + 8 + 8 * 64);

    // Enqueue succeeds once; duplicate sessionIdHash is rejected
    pool.enqueue_permit_relay(&req1)
        .await
        .expect("first enqueue should succeed");
    assert!(pool.enqueue_permit_relay(&req1).await.is_err());

    // Mock Monad RPC: eth_getTransactionCount returns nonce 5; first eth_sendRawTransaction returns 503, second returns txHash
    let send_calls = Arc::new(AtomicUsize::new(0));
    let send_calls_for_mock = send_calls.clone();
    let expected_tx_hash = format!("0x{}", "ef".repeat(32));
    let expected_tx_for_mock = expected_tx_hash.clone();

    let mock_rpc = axum::Router::new().route(
        "/",
        axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
            let send_calls = send_calls_for_mock.clone();
            let expected_tx = expected_tx_for_mock.clone();
            async move {
                let method = body
                    .get("method")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                if method == "eth_getTransactionCount" {
                    return (
                        StatusCode::OK,
                        axum::Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": 1,
                            "result": "0x5"
                        })),
                    );
                }
                if method == "eth_sendRawTransaction" {
                    let n = send_calls.fetch_add(1, Ordering::Relaxed);
                    if n == 0 {
                        return (
                            StatusCode::SERVICE_UNAVAILABLE,
                            axum::Json(serde_json::json!({"error": "busy"})),
                        );
                    }
                    return (
                        StatusCode::OK,
                        axum::Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": 1,
                            "result": expected_tx
                        })),
                    );
                }
                (
                    StatusCode::BAD_REQUEST,
                    axum::Json(serde_json::json!({"error": "unexpected method"})),
                )
            }
        }),
    );

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let rpc_url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        axum::serve(listener, mock_rpc).await.unwrap();
    });

    let http_client = reqwest::Client::new();
    const MULTI_LEDGER: &str = "0x3333333333333333333333333333333333333333";

    // 1. Third-party payer (from != any configured relayer shard) is rejected immediately at enqueue
    let mut third_party_req = req1.clone();
    third_party_req.from = ADDR_B.to_string();
    third_party_req.to = ADDR_A.to_string();
    third_party_req.session_id_hash = format!("0x{}", "33".repeat(32));
    let tp_pool = RelayerPool::new(143, vec![ADDR_A.to_string()], metrics.clone());
    assert!(tp_pool
        .enqueue_permit_relay(&third_party_req)
        .await
        .is_err());

    // 2. FailClosedKmsSigner refuses to sign (production default) without creating a nonce gap
    let outcome = process_next_shard_item(
        &pool,
        0,
        MULTI_LEDGER,
        &rpc_url,
        &http_client,
        &FailClosedKmsSigner,
        &metrics,
    )
    .await;
    assert!(matches!(outcome, SubmissionOutcome::Dropped { .. }));
    assert_eq!(
        metrics.relayer_submission_failures.load(Ordering::Relaxed),
        1
    );
    assert_eq!(metrics.relayer_nonce_conflicts.load(Ordering::Relaxed), 1);

    // 3. Enqueue a second permit and run MockTestSigner: first attempt retries on 503,
    // second broadcasts at chain pending nonce 5 (no nonce gap left by the dropped permit above!)
    let mut req2 = req1;
    req2.session_id_hash = session_2;
    pool.enqueue_permit_relay(&req2).await.unwrap();

    let first_try = process_next_shard_item(
        &pool,
        0,
        MULTI_LEDGER,
        &rpc_url,
        &http_client,
        &MockTestSigner,
        &metrics,
    )
    .await;
    assert!(matches!(
        first_try,
        SubmissionOutcome::Requeued { attempt: 1, .. }
    ));
    assert_eq!(metrics.relayer_retry_attempts.load(Ordering::Relaxed), 1);

    let second_try = process_next_shard_item(
        &pool,
        0,
        MULTI_LEDGER,
        &rpc_url,
        &http_client,
        &MockTestSigner,
        &metrics,
    )
    .await;
    assert_eq!(
        second_try,
        SubmissionOutcome::Broadcast {
            tx_hash: expected_tx_hash,
            nonce: 5,
            shard: ADDR_A.to_lowercase(),
        }
    );
    assert_eq!(
        metrics
            .relayer_submissions_broadcast
            .load(Ordering::Relaxed),
        1
    );
}
