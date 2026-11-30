use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

use dashmap::DashMap;
use redis::aio::ConnectionManager;
use redis::AsyncCommands;
use tracing::warn;

use crate::config::GatewayConfig;
use crate::metrics::GatewayMetrics;

const CACHE_HIT_TTL_SECS: u64 = 300;
const CACHE_MISS_TTL_SECS: u64 = 30;
const RATE_WINDOW_SECS: u64 = 60;
const MAX_LOCAL_CACHE_ENTRIES: usize = 10_000;
const MAX_RATE_BUCKETS: usize = 50_000;

/// Atomic Redis sliding-window increment + TTL enforcement.
/// Also repairs any key left without a TTL if a prior client crashed mid-window.
const REDIS_RATE_LIMIT_LUA: &str = r#"
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if count == 1 or ttl < 0 then
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return count
"#;

#[derive(Debug, Clone)]
struct LocalEntry {
    value: Option<String>,
    expires_at: Instant,
}

#[derive(Debug, Clone)]
struct RateBucket {
    count: u32,
    window_start: Instant,
}

/// High-throughput `@username` forward/reverse cache and sliding-window rate limiter.
/// Uses Redis when `REDIS_URL` is configured, and falls back transparently to a lock-free
/// in-memory `DashMap` TTL store when Redis is absent or unreachable.
pub struct EdgeCache {
    redis: Option<ConnectionManager>,
    local_cache: DashMap<String, LocalEntry>,
    rate_buckets: DashMap<String, RateBucket>,
    rate_limit_per_min: u32,
    max_local_cache_entries: usize,
    max_rate_buckets: usize,
    supabase_url: Option<String>,
    supabase_anon_key: Option<String>,
    http: reqwest::Client,
    metrics: Arc<GatewayMetrics>,
}

impl EdgeCache {
    pub async fn new(config: &GatewayConfig, metrics: Arc<GatewayMetrics>) -> Self {
        let redis = match &config.redis_url {
            Some(url) => match redis::Client::open(url.as_str()) {
                Ok(client) => match ConnectionManager::new(client).await {
                    Ok(conn) => Some(conn),
                    Err(_) => {
                        warn!("Redis connection failed; falling back to in-memory cache");
                        None
                    }
                },
                Err(_) => {
                    warn!("Invalid REDIS_URL; falling back to in-memory cache");
                    None
                }
            },
            None => None,
        };

        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .expect("failed to build reqwest client");

        Self {
            redis,
            local_cache: DashMap::new(),
            rate_buckets: DashMap::new(),
            rate_limit_per_min: config.rate_limit_per_min,
            max_local_cache_entries: MAX_LOCAL_CACHE_ENTRIES,
            max_rate_buckets: MAX_RATE_BUCKETS,
            supabase_url: config.supabase_url.clone(),
            supabase_anon_key: config.supabase_anon_key.clone(),
            http,
            metrics,
        }
    }

    pub fn with_capacity_limits(
        mut self,
        max_local_cache_entries: usize,
        max_rate_buckets: usize,
    ) -> Self {
        self.max_local_cache_entries = max_local_cache_entries.max(1);
        self.max_rate_buckets = max_rate_buckets.max(1);
        self
    }

    /// Normalize a username identically to `src/services/usernameAuth.ts` (lowercase, 1->l, 0->o).
    pub fn normalize_username(raw: &str) -> String {
        raw.trim()
            .trim_start_matches('@')
            .to_lowercase()
            .replace('1', "l")
            .replace('0', "o")
    }

    /// Enforce per-key rate limit (`rate_limit_per_min` requests per 60s window).
    pub async fn allow_request(&self, client_key: &str) -> bool {
        if let Some(mut conn) = self.redis.clone() {
            let redis_key = format!("tappay:rl:{client_key}");
            let script = redis::Script::new(REDIS_RATE_LIMIT_LUA);
            let count: redis::RedisResult<u32> = script
                .key(&redis_key)
                .arg(RATE_WINDOW_SECS)
                .invoke_async(&mut conn)
                .await;
            if let Ok(c) = count {
                if c > self.rate_limit_per_min {
                    self.metrics
                        .rate_limited_requests
                        .fetch_add(1, Ordering::Relaxed);
                    return false;
                }
                return true;
            }
        }

        let now = Instant::now();
        let window = Duration::from_secs(RATE_WINDOW_SECS);
        if self.rate_buckets.len() >= self.max_rate_buckets
            && !self.rate_buckets.contains_key(client_key)
        {
            self.rate_buckets
                .retain(|_, bucket| now.duration_since(bucket.window_start) < window);
            if self.rate_buckets.len() >= self.max_rate_buckets {
                // Drop DashMap iterator (and its shard read lock) before acquiring write lock in remove().
                let evict_key = self.rate_buckets.iter().next().map(|e| e.key().clone());
                if let Some(evict_key) = evict_key {
                    self.rate_buckets.remove(&evict_key);
                }
            }
        }

        let mut entry = self
            .rate_buckets
            .entry(client_key.to_string())
            .or_insert(RateBucket {
                count: 0,
                window_start: now,
            });
        if now.duration_since(entry.window_start) >= window {
            entry.count = 0;
            entry.window_start = now;
        }
        entry.count += 1;
        if entry.count > self.rate_limit_per_min {
            self.metrics
                .rate_limited_requests
                .fetch_add(1, Ordering::Relaxed);
            return false;
        }
        true
    }

    /// Pre-populate or update a cached mapping (used by tests and write-through hooks).
    pub async fn put_username(&self, username: &str, address: Option<&str>) {
        let key = format!("tappay:u:{}", Self::normalize_username(username));
        let ttl = if address.is_some() {
            CACHE_HIT_TTL_SECS
        } else {
            CACHE_MISS_TTL_SECS
        };
        self.store_entry(&key, address.map(|a| a.to_lowercase()), ttl)
            .await;
    }

    pub async fn put_reverse(&self, address: &str, username: Option<&str>) {
        let key = format!("tappay:a:{}", address.trim().to_lowercase());
        let ttl = if username.is_some() {
            CACHE_HIT_TTL_SECS
        } else {
            CACHE_MISS_TTL_SECS
        };
        self.store_entry(&key, username.map(|u| u.to_lowercase()), ttl)
            .await;
    }

    /// Resolve `@username` -> wallet address with Redis/local TTL cache + Supabase RPC fallback.
    pub async fn resolve_username(&self, raw_username: &str) -> Option<String> {
        let normalized = Self::normalize_username(raw_username);
        if normalized.is_empty() {
            return None;
        }
        let key = format!("tappay:u:{normalized}");
        if let Some(hit) = self.load_entry(&key).await {
            self.metrics.cache_hits.fetch_add(1, Ordering::Relaxed);
            return hit;
        }

        self.metrics.cache_misses.fetch_add(1, Ordering::Relaxed);
        let fetched = self
            .fetch_supabase_rpc(
                "resolve_username",
                serde_json::json!({ "p_username": normalized }),
            )
            .await;

        if let Ok(value) = fetched {
            let ttl = if value.is_some() {
                CACHE_HIT_TTL_SECS
            } else {
                CACHE_MISS_TTL_SECS
            };
            self.store_entry(&key, value.clone(), ttl).await;
            return value;
        }
        None
    }

    /// Reverse-resolve wallet address -> `@username` with Redis/local TTL cache + Supabase fallback.
    pub async fn reverse_resolve(&self, raw_address: &str) -> Option<String> {
        let normalized = raw_address.trim().to_lowercase();
        let key = format!("tappay:a:{normalized}");
        if let Some(hit) = self.load_entry(&key).await {
            self.metrics.cache_hits.fetch_add(1, Ordering::Relaxed);
            return hit;
        }

        self.metrics.cache_misses.fetch_add(1, Ordering::Relaxed);
        let fetched = self
            .fetch_supabase_rpc(
                "reverse_resolve_address",
                serde_json::json!({ "p_address": normalized }),
            )
            .await;

        if let Ok(value) = fetched {
            let ttl = if value.is_some() {
                CACHE_HIT_TTL_SECS
            } else {
                CACHE_MISS_TTL_SECS
            };
            self.store_entry(&key, value.clone(), ttl).await;
            return value;
        }
        None
    }

    async fn load_entry(&self, key: &str) -> Option<Option<String>> {
        if let Some(mut conn) = self.redis.clone() {
            if let Ok(Some(raw)) = conn.get::<_, Option<String>>(key).await {
                return Some(if raw == "__NONE__" { None } else { Some(raw) });
            }
        }
        if let Some(entry) = self.local_cache.get(key) {
            if Instant::now() < entry.expires_at {
                return Some(entry.value.clone());
            }
        }
        self.local_cache.remove(key);
        None
    }

    async fn store_entry(&self, key: &str, value: Option<String>, ttl_secs: u64) {
        if let Some(mut conn) = self.redis.clone() {
            let encoded = value.clone().unwrap_or_else(|| "__NONE__".to_string());
            if conn
                .set_ex::<_, _, ()>(key, encoded, ttl_secs)
                .await
                .is_ok()
            {
                return;
            }
        }
        let now = Instant::now();
        if self.local_cache.len() >= self.max_local_cache_entries
            && !self.local_cache.contains_key(key)
        {
            self.local_cache.retain(|_, entry| entry.expires_at > now);
            if self.local_cache.len() >= self.max_local_cache_entries {
                // Drop DashMap iterator (and its shard read lock) before acquiring write lock in remove().
                let evict_key = self.local_cache.iter().next().map(|e| e.key().clone());
                if let Some(evict_key) = evict_key {
                    self.local_cache.remove(&evict_key);
                }
            }
        }
        self.local_cache.insert(
            key.to_string(),
            LocalEntry {
                value,
                expires_at: now + Duration::from_secs(ttl_secs),
            },
        );
    }

    async fn fetch_supabase_rpc(
        &self,
        rpc_name: &str,
        body: serde_json::Value,
    ) -> Result<Option<String>, String> {
        let (Some(url), Some(anon_key)) = (&self.supabase_url, &self.supabase_anon_key) else {
            return Err("Supabase not configured".to_string());
        };
        let endpoint = format!("{}/rest/v1/rpc/{rpc_name}", url.trim_end_matches('/'));
        let resp = self
            .http
            .post(endpoint)
            .header("apikey", anon_key)
            .header("Authorization", format!("Bearer {anon_key}"))
            .json(&body)
            .send()
            .await
            .map_err(|e| e.to_string())?;

        if !resp.status().is_success() {
            return Err(format!("Supabase RPC HTTP {}", resp.status()));
        }

        let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        Ok(val.as_str().map(|s| s.to_string()))
    }
}
