use std::env;
#[derive(Clone)]
pub struct GatewayConfig {
    pub port: u16,
    pub cluster: String,
    pub rpc_url: String,
    pub coingecko_key: String,
    pub coingecko_plan: String,
    pub jupiter_key: String,
    pub cache_seconds: u64,
    pub max_age_seconds: u64,
    pub rate_limit: u32,
    pub min_reserve: f64,
}
impl GatewayConfig {
    pub fn from_env() -> Result<Self, String> {
        let cluster = env::var("SOLANA_CLUSTER").unwrap_or_else(|_| "devnet".into());
        if !["devnet", "mainnet-beta"].contains(&cluster.as_str()) {
            return Err("Invalid SOLANA_CLUSTER".into());
        }
        let plan = env::var("COINGECKO_API_PLAN").unwrap_or_else(|_| "pro".into());
        if !["pro", "demo"].contains(&plan.as_str()) {
            return Err("COINGECKO_API_PLAN must be pro or demo".into());
        }
        Ok(Self {
            port: number("PORT", 8080) as u16,
            rpc_url: env::var("SOLANA_RPC_URL").unwrap_or_else(|_| {
                if cluster == "devnet" {
                    "https://api.devnet.solana.com".into()
                } else {
                    "https://api.mainnet-beta.solana.com".into()
                }
            }),
            cluster,
            coingecko_key: env::var("COINGECKO_API_KEY").unwrap_or_default(),
            coingecko_plan: plan,
            jupiter_key: env::var("JUPITER_API_KEY").unwrap_or_default(),
            cache_seconds: number("PRICE_CACHE_SECONDS", 25).clamp(5, 60),
            max_age_seconds: number("PRICE_MAX_AGE_SECONDS", 120).clamp(30, 300),
            rate_limit: number("RATE_LIMIT_PER_MINUTE", 120).clamp(1, 10000) as u32,
            min_reserve: number("MIN_POOL_RESERVE_USD", 100000) as f64,
        })
    }
    pub fn cg_root(&self) -> &'static str {
        if self.coingecko_plan == "demo" {
            "https://api.coingecko.com/api/v3"
        } else {
            "https://pro-api.coingecko.com/api/v3"
        }
    }
    pub fn cg_header(&self) -> &'static str {
        if self.coingecko_plan == "demo" {
            "x-cg-demo-api-key"
        } else {
            "x-cg-pro-api-key"
        }
    }
}
fn number(name: &str, default: u64) -> u64 {
    env::var(name)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}
pub fn valid_key(value: &str) -> bool {
    value.len() <= 44 && bs58::decode(value).into_vec().is_ok_and(|b| b.len() == 32)
}
