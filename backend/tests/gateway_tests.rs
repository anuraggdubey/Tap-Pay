use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use serde_json::json;
use std::sync::Arc;
use tappay_gateway::{
    config::{valid_key, GatewayConfig},
    routes::{build_router, price_response, AppState},
};
use tower::ServiceExt;
fn state() -> Arc<AppState> {
    Arc::new(AppState::new(GatewayConfig {
        port: 8080,
        cluster: "devnet".into(),
        rpc_url: "https://api.devnet.solana.com".into(),
        coingecko_key: String::new(),
        coingecko_plan: "pro".into(),
        jupiter_key: String::new(),
        cache_seconds: 25,
        max_age_seconds: 120,
        rate_limit: 2,
        min_reserve: 100000.0,
    }))
}
#[test]
fn timestamps_and_positive_prices_are_required() {
    let raw = json!({"solana":{"inr":10000,"usd":120,"last_updated_at":990},"usd-coin":{"inr":83,"usd":1,"last_updated_at":950}});
    let out = price_response(&raw, 1000, 120).unwrap();
    assert_eq!(out["updatedAt"], 950000);
    assert_eq!(out["stale"], false);
    assert_eq!(price_response(&raw, 1100, 120).unwrap()["stale"], true);
    let mut bad = raw.clone();
    bad["solana"]["usd"] = json!(0);
    assert!(price_response(&bad, 1000, 120).is_err());
    let mut future = raw;
    future["solana"]["last_updated_at"] = json!(2000);
    assert!(price_response(&future, 1000, 120).is_err());
}
#[test]
fn keys_preserve_case_and_reject_evm() {
    assert!(valid_key("So11111111111111111111111111111111111111112"));
    assert!(!valid_key("0x1234"));
    assert!(!valid_key("O0invalid"));
}
#[tokio::test]
async fn missing_key_fails_closed_and_routes_are_rate_limited() {
    let app = build_router(state());
    for expected in [
        StatusCode::SERVICE_UNAVAILABLE,
        StatusCode::SERVICE_UNAVAILABLE,
        StatusCode::TOO_MANY_REQUESTS,
    ] {
        let r = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/v1/prices")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r.status(), expected);
    }
}
#[tokio::test]
async fn invalid_mints_and_devnet_swaps_are_rejected() {
    let app = build_router(state());
    assert_eq!(
        app.clone()
            .oneshot(
                Request::builder()
                    .uri("/v1/tokens/0x123")
                    .body(Body::empty())
                    .unwrap()
            )
            .await
            .unwrap()
            .status(),
        StatusCode::BAD_REQUEST
    );
    let response=app.oneshot(Request::builder().method("POST").uri("/v1/swaps/build").header("content-type","application/json").body(Body::from(r#"{"inputMint":"So11111111111111111111111111111111111111112","amount":"1","taker":"11111111111111111111111111111111","minimumUsdc":"1"}"#)).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
}
