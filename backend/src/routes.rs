use crate::config::{valid_key, GatewayConfig};
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, Path, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    net::SocketAddr,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex;
const MAINNET_USDC: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WSOL: &str = "So11111111111111111111111111111111111111112";
type ApiError = (StatusCode, Json<Value>);
fn error(status: StatusCode, text: &str) -> ApiError {
    (status, Json(json!({"error":text})))
}
#[derive(Clone)]
struct Entry {
    value: Value,
    fetched: Instant,
}
pub struct AppState {
    pub config: GatewayConfig,
    pub http: reqwest::Client,
    cache: DashMap<String, Entry>,
    locks: DashMap<String, Arc<Mutex<()>>>,
    rates: DashMap<String, (Instant, u32)>,
    requests: AtomicU64,
    upstream_failures: AtomicU64,
}
impl AppState {
    pub fn new(config: GatewayConfig) -> Self {
        Self {
            config,
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .build()
                .expect("HTTP client"),
            cache: DashMap::new(),
            locks: DashMap::new(),
            rates: DashMap::new(),
            requests: AtomicU64::new(0),
            upstream_failures: AtomicU64::new(0),
        }
    }
    fn limit(&self, peer: Option<ConnectInfo<SocketAddr>>) -> Result<(), ApiError> {
        self.requests.fetch_add(1, Ordering::Relaxed);
        let key = peer
            .map(|p| p.0.ip().to_string())
            .unwrap_or_else(|| "local".into());
        if self.rates.len() >= 10000 && !self.rates.contains_key(&key) {
            self.rates
                .retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
            if self.rates.len() >= 10000 {
                return Err(error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "Gateway capacity reached",
                ));
            }
        }
        let mut rate = self.rates.entry(key).or_insert((Instant::now(), 0));
        if rate.0.elapsed() > Duration::from_secs(60) {
            *rate = (Instant::now(), 0);
        }
        rate.1 += 1;
        if rate.1 > self.config.rate_limit {
            return Err(error(
                StatusCode::TOO_MANY_REQUESTS,
                "Rate limit exceeded. Retry later.",
            ));
        }
        Ok(())
    }
    async fn upstream(&self, path: &str) -> Result<Value, ApiError> {
        if self.config.coingecko_key.is_empty() {
            return Err(error(
                StatusCode::SERVICE_UNAVAILABLE,
                "CoinGecko API key is not configured on the gateway",
            ));
        }
        let response = self
            .http
            .get(format!("{}{path}", self.config.cg_root()))
            .header(self.config.cg_header(), &self.config.coingecko_key)
            .send()
            .await
            .map_err(|_| error(StatusCode::BAD_GATEWAY, "CoinGecko request unavailable"))?;
        if !response.status().is_success() {
            self.upstream_failures.fetch_add(1, Ordering::Relaxed);
            return Err(error(
                if response.status().as_u16() == 429 {
                    StatusCode::TOO_MANY_REQUESTS
                } else {
                    StatusCode::BAD_GATEWAY
                },
                "CoinGecko unavailable; check server plan/key or retry later",
            ));
        }
        response
            .json()
            .await
            .map_err(|_| error(StatusCode::BAD_GATEWAY, "Invalid CoinGecko response"))
    }
    async fn cached(&self, path: &str) -> Result<Value, ApiError> {
        if let Some(entry) = self.cache.get(path) {
            if entry.fetched.elapsed().as_secs() < self.config.cache_seconds {
                return Ok(entry.value.clone());
            }
        }
        if self.locks.len() >= 512 && !self.locks.contains_key(path) {
            return Err(error(
                StatusCode::TOO_MANY_REQUESTS,
                "Token query capacity reached",
            ));
        }
        let lock = self
            .locks
            .entry(path.into())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone();
        let _guard = lock.lock().await;
        if let Some(entry) = self.cache.get(path) {
            if entry.fetched.elapsed().as_secs() < self.config.cache_seconds {
                return Ok(entry.value.clone());
            }
        }
        let value = self.upstream(path).await?;
        if self.cache.len() >= 512 {
            self.cache
                .retain(|_, e| e.fetched.elapsed().as_secs() < 300);
        }
        self.cache.insert(
            path.into(),
            Entry {
                value: value.clone(),
                fetched: Instant::now(),
            },
        );
        Ok(value)
    }
}
pub fn build_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/metrics", get(metrics))
        .route("/v1/prices", get(prices))
        .route("/v1/tokens/:mint", get(token))
        .route("/v1/swaps/build", post(swap_build))
        .layer(DefaultBodyLimit::max(8192))
        .with_state(state)
}
async fn health(State(s): State<Arc<AppState>>) -> Json<Value> {
    Json(
        json!({"status":"ok","cluster":s.config.cluster,"pricesConfigured":!s.config.coingecko_key.is_empty()}),
    )
}
async fn metrics(State(s): State<Arc<AppState>>) -> impl IntoResponse {
    (
        [("content-type", "text/plain; version=0.0.4")],
        format!(
            "tappay_gateway_requests {}\ntappay_upstream_failures {}\n",
            s.requests.load(Ordering::Relaxed),
            s.upstream_failures.load(Ordering::Relaxed)
        ),
    )
}
pub fn price_response(raw: &Value, now: u64, max_age: u64) -> Result<Value, ApiError> {
    let mut output = json!({"attribution":"Price data by CoinGecko","attributionUrl":"https://www.coingecko.com/"});
    let mut oldest = now;
    for id in ["solana", "usd-coin"] {
        for currency in ["inr", "usd"] {
            let value = raw[id][currency]
                .as_f64()
                .filter(|n| n.is_finite() && *n > 0.0)
                .ok_or_else(|| error(StatusCode::BAD_GATEWAY, "Price data is incomplete"))?;
            output[id][currency] = json!(value.to_string());
        }
        let updated = raw[id]["last_updated_at"]
            .as_u64()
            .filter(|t| *t <= now + 5)
            .ok_or_else(|| {
                error(
                    StatusCode::BAD_GATEWAY,
                    "Price update time missing or invalid",
                )
            })?;
        oldest = oldest.min(updated);
    }
    output["updatedAt"] = json!(oldest * 1000);
    output["stale"] = json!(now.saturating_sub(oldest) > max_age);
    Ok(output)
}
fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
async fn prices(
    State(s): State<Arc<AppState>>,
    peer: Option<ConnectInfo<SocketAddr>>,
) -> Result<Json<Value>, ApiError> {
    s.limit(peer)?;
    let path = "/simple/price?ids=solana,usd-coin&vs_currencies=inr,usd&include_last_updated_at=true&include_24hr_change=true";
    let raw = match s.cached(path).await {
        Ok(v) => v,
        Err(e) => {
            if let Some(last) = s.cache.get(path) {
                let mut response =
                    price_response(&last.value, now_seconds(), s.config.max_age_seconds)?;
                response["stale"] = json!(true);
                return Ok(Json(response));
            }
            return Err(e);
        }
    };
    Ok(Json(price_response(
        &raw,
        now_seconds(),
        s.config.max_age_seconds,
    )?))
}
fn numeric(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .or_else(|| value.as_str()?.parse().ok())
        .filter(|x| x.is_finite() && *x > 0.0)
}
async fn token_data(s: &AppState, mint: &str) -> Result<Value, ApiError> {
    if !valid_key(mint) {
        return Err(error(StatusCode::BAD_REQUEST, "Invalid Solana mint"));
    }
    let price_path = format!("/onchain/simple/networks/solana/token_price/{mint}");
    let info_path = format!("/onchain/networks/solana/tokens/{mint}/info");
    let pools_path = format!("/onchain/networks/solana/tokens/{mint}/pools");
    let (price, info, pools) = tokio::try_join!(
        s.cached(&price_path),
        s.cached(&info_path),
        s.cached(&pools_path)
    )?;
    let attributes = &info["data"]["attributes"];
    let price_usd = numeric(&price["data"]["attributes"]["token_prices"][mint]);
    let reserve = pools["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| numeric(&p["attributes"]["reserve_in_usd"]))
        .reduce(f64::max);
    let mint_authority = attributes["mint_authority"].as_str();
    let freeze_authority = attributes["freeze_authority"].as_str();
    let mut reasons = Vec::new();
    if price_usd.is_none() {
        reasons.push("No market price available");
    }
    if mint != MAINNET_USDC && mint != WSOL {
        if mint_authority != Some("no") {
            reasons.push("Mint authority is active or unknown");
        }
        if freeze_authority != Some("no") {
            reasons.push("Freeze authority is active or unknown");
        }
        if reserve.is_none_or(|r| r < s.config.min_reserve) {
            reasons.push("Pool reserve is below the configured threshold or unknown");
        }
    }
    Ok(
        json!({"mint":mint,"symbol":attributes["symbol"].as_str().unwrap_or("SPL"),"name":attributes["name"].as_str().unwrap_or("Unknown token"),
        "priceUsd":price_usd.map(|n| n.to_string()),"reserveUsd":reserve.map(|n| n.to_string()),"minPoolReserveUsd":s.config.min_reserve,
        "mintAuthority":mint_authority,"freezeAuthority":freeze_authority,"verified":attributes["gt_verified"].as_bool().unwrap_or(false),
        "eligible":reasons.is_empty(),"reasons":reasons,"updatedAt":now_seconds()*1000,"attribution":"On-chain data provided by GeckoTerminal"}),
    )
}
async fn token(
    State(s): State<Arc<AppState>>,
    Path(mint): Path<String>,
    peer: Option<ConnectInfo<SocketAddr>>,
) -> Result<Json<Value>, ApiError> {
    s.limit(peer)?;
    Ok(Json(token_data(&s, &mint).await?))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SwapRequest {
    input_mint: String,
    amount: String,
    taker: String,
    minimum_usdc: String,
}
async fn swap_build(
    State(s): State<Arc<AppState>>,
    peer: Option<ConnectInfo<SocketAddr>>,
    Json(body): Json<SwapRequest>,
) -> Result<Json<Value>, ApiError> {
    s.limit(peer)?;
    if s.config.cluster != "mainnet-beta" {
        return Err(error(
            StatusCode::BAD_REQUEST,
            "Swaps are only available on mainnet",
        ));
    }
    if !valid_key(&body.input_mint)
        || !valid_key(&body.taker)
        || body.amount.parse::<u64>().ok().filter(|x| *x > 0).is_none()
        || body
            .minimum_usdc
            .parse::<u64>()
            .ok()
            .filter(|x| *x > 0)
            .is_none()
    {
        return Err(error(StatusCode::BAD_REQUEST, "Invalid swap fields"));
    }
    if body.input_mint != WSOL
        && !token_data(&s, &body.input_mint).await?["eligible"]
            .as_bool()
            .unwrap_or(false)
    {
        return Err(error(
            StatusCode::BAD_REQUEST,
            "Token did not pass acceptance checks",
        ));
    }
    if s.config.jupiter_key.is_empty() {
        return Err(error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Jupiter API key is not configured",
        ));
    }
    let response = s
        .http
        .get("https://api.jup.ag/swap/v2/build")
        .header("x-api-key", &s.config.jupiter_key)
        .query(&[
            ("inputMint", body.input_mint.as_str()),
            ("outputMint", MAINNET_USDC),
            ("amount", body.amount.as_str()),
            ("taker", body.taker.as_str()),
            ("slippageBps", "50"),
        ])
        .send()
        .await
        .map_err(|_| error(StatusCode::BAD_GATEWAY, "Swap quote unavailable"))?;
    if !response.status().is_success() {
        return Err(error(
            StatusCode::BAD_GATEWAY,
            "No executable swap route returned",
        ));
    }
    let raw: Value = response
        .json()
        .await
        .map_err(|_| error(StatusCode::BAD_GATEWAY, "Invalid swap response"))?;
    let threshold = raw["otherAmountThreshold"]
        .as_str()
        .and_then(|n| n.parse::<u64>().ok())
        .unwrap_or(0);
    let minimum = body.minimum_usdc.parse::<u64>().unwrap_or(u64::MAX);
    if raw["inputMint"] != body.input_mint
        || raw["outputMint"] != MAINNET_USDC
        || raw["inAmount"] != body.amount
        || threshold < minimum
        || raw["swapMode"] != "ExactIn"
    {
        return Err(error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "Route cannot guarantee the merchant's USDC amount. Refresh or choose USDC.",
        ));
    }
    let mut result = raw;
    result["expiresAt"] = json!(now_seconds() * 1000 + 30000);
    Ok(Json(result))
}
