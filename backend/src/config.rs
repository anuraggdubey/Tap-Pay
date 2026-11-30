use std::env;

#[derive(Debug, Clone)]
pub struct GatewayConfig {
    pub port: u16,
    pub monad_rpc_url: String,
    pub monad_ws_rpc_url: Option<String>,
    pub monad_chain_id: u64,
    pub tappay_ledger_address: Option<String>,
    pub multi_token_ledger_address: Option<String>,
    pub indexer_poll_ms: u64,
    pub redis_url: Option<String>,
    pub supabase_url: Option<String>,
    pub supabase_anon_key: Option<String>,
    pub rate_limit_per_min: u32,
    pub trust_proxy_headers: bool,
    pub relayer_shard_addresses: Vec<String>,
    pub relayer_submission_enabled: bool,
    pub optimistic_push_enabled: bool,
    pub optimistic_max_amount_wei: u128,
}

/// Default cap for two-stage optimistic push (20 AUSD/USDC in 6-decimal units).
/// High-value payments must always wait for on-chain block finality.
pub const DEFAULT_OPTIMISTIC_MAX_AMOUNT_WEI: u128 = 20_000_000;

impl GatewayConfig {
    pub fn from_env() -> Self {
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(8080);

        let monad_rpc_url = env::var("MONAD_RPC_URL")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "https://rpc.monad.xyz".to_string());

        let monad_ws_rpc_url =
            opt_non_empty_env("MONAD_WS_RPC_URL").filter(|v| is_allowed_ws_url(v));

        let monad_chain_id = env::var("MONAD_CHAIN_ID")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(143);

        let indexer_poll_ms = env::var("INDEXER_POLL_MS")
            .ok()
            .and_then(|v| v.parse().ok())
            .filter(|&v| v >= 100)
            .unwrap_or(400);

        let rate_limit_per_min = env::var("RATE_LIMIT_PER_MIN")
            .ok()
            .and_then(|v| v.parse().ok())
            .filter(|&v| v > 0)
            .unwrap_or(120);

        let relayer_shard_addresses = env::var("RELAYER_SHARD_ADDRESSES")
            .ok()
            .map(|raw| {
                raw.split(',')
                    .map(|s| s.trim().to_lowercase())
                    .filter(|s| is_valid_evm_address(s))
                    .collect()
            })
            .unwrap_or_default();

        let trust_proxy_headers = env_bool("TRUST_PROXY_HEADERS", false);
        let relayer_submission_enabled = env_bool("RELAYER_SUBMISSION_ENABLED", false);
        let optimistic_push_enabled = env_bool("OPTIMISTIC_PUSH_ENABLED", false);
        let optimistic_max_amount_wei = env::var("OPTIMISTIC_MAX_AMOUNT_WEI")
            .ok()
            .and_then(|v| v.trim().parse::<u128>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(DEFAULT_OPTIMISTIC_MAX_AMOUNT_WEI);

        Self {
            port,
            monad_rpc_url,
            monad_ws_rpc_url,
            monad_chain_id,
            tappay_ledger_address: opt_address_env("TAPPAY_LEDGER_ADDRESS"),
            multi_token_ledger_address: opt_address_env("MULTI_TOKEN_LEDGER_ADDRESS"),
            indexer_poll_ms,
            redis_url: opt_non_empty_env("REDIS_URL"),
            supabase_url: opt_non_empty_env("SUPABASE_URL"),
            supabase_anon_key: opt_non_empty_env("SUPABASE_ANON_KEY"),
            rate_limit_per_min,
            trust_proxy_headers,
            relayer_shard_addresses,
            relayer_submission_enabled,
            optimistic_push_enabled,
            optimistic_max_amount_wei,
        }
    }
}

/// Permit `wss://` everywhere and plaintext `ws://` strictly for loopback testing/dev.
pub fn is_allowed_ws_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    if lower.starts_with("wss://") && lower.len() > "wss://".len() {
        return true;
    }
    if let Some(rest) = lower.strip_prefix("ws://") {
        let host = rest.split('/').next().unwrap_or("");
        return host == "127.0.0.1"
            || host.starts_with("127.0.0.1:")
            || host == "localhost"
            || host.starts_with("localhost:")
            || host == "[::1]"
            || host.starts_with("[::1]:");
    }
    false
}

fn env_bool(name: &str, default: bool) -> bool {
    env::var(name)
        .ok()
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(default)
}

fn opt_non_empty_env(name: &str) -> Option<String> {
    env::var(name)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn opt_address_env(name: &str) -> Option<String> {
    opt_non_empty_env(name)
        .map(|v| v.to_lowercase())
        .filter(|v| is_valid_evm_address(v))
}

pub fn is_valid_evm_address(addr: &str) -> bool {
    let stripped = addr.strip_prefix("0x").or_else(|| addr.strip_prefix("0X"));
    match stripped {
        Some(hex_part) => hex_part.len() == 40 && hex_part.bytes().all(|b| b.is_ascii_hexdigit()),
        None => false,
    }
}

pub fn is_valid_bytes32(hex_str: &str) -> bool {
    let stripped = hex_str
        .strip_prefix("0x")
        .or_else(|| hex_str.strip_prefix("0X"));
    match stripped {
        Some(hex_part) => hex_part.len() == 64 && hex_part.bytes().all(|b| b.is_ascii_hexdigit()),
        None => false,
    }
}
