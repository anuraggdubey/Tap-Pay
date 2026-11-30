use std::sync::atomic::{AtomicU64, Ordering};

/// Lock-free atomic counters rendered in Prometheus text exposition format at `/metrics`.
#[derive(Debug, Default)]
pub struct GatewayMetrics {
    pub ws_active_connections: AtomicU64,
    pub ws_events_fanned_out: AtomicU64,
    pub indexer_head_block: AtomicU64,
    pub indexer_logs_processed: AtomicU64,
    pub indexer_ws_events: AtomicU64,
    pub indexer_ws_reconnects: AtomicU64,
    pub indexer_rpc_errors: AtomicU64,
    pub cache_hits: AtomicU64,
    pub cache_misses: AtomicU64,
    pub rate_limited_requests: AtomicU64,
    pub relayer_requests_accepted: AtomicU64,
    pub relayer_requests_rejected: AtomicU64,
    pub relayer_submissions_broadcast: AtomicU64,
    pub relayer_submission_failures: AtomicU64,
    pub relayer_rpc_errors: AtomicU64,
    pub relayer_nonce_conflicts: AtomicU64,
    pub relayer_retry_attempts: AtomicU64,
    pub optimistic_pushes_accepted: AtomicU64,
    pub optimistic_pushes_rejected: AtomicU64,
}

impl GatewayMetrics {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn render_prometheus(&self) -> String {
        format!(
            "# HELP tappay_ws_active_connections Active receiver WebSocket connections\n\
             # TYPE tappay_ws_active_connections gauge\n\
             tappay_ws_active_connections {}\n\
             # HELP tappay_ws_events_fanned_out Total payment events pushed to receivers\n\
             # TYPE tappay_ws_events_fanned_out counter\n\
             tappay_ws_events_fanned_out {}\n\
             # HELP tappay_indexer_head_block Latest Monad block indexed\n\
             # TYPE tappay_indexer_head_block gauge\n\
             tappay_indexer_head_block {}\n\
             # HELP tappay_indexer_logs_processed Total PaymentLogged logs indexed\n\
             # TYPE tappay_indexer_logs_processed counter\n\
             tappay_indexer_logs_processed {}\n\
             # HELP tappay_indexer_ws_events Total PaymentLogged logs received via eth_subscribe\n\
             # TYPE tappay_indexer_ws_events counter\n\
             tappay_indexer_ws_events {}\n\
             # HELP tappay_indexer_ws_reconnects Total eth_subscribe WebSocket reconnects\n\
             # TYPE tappay_indexer_ws_reconnects counter\n\
             tappay_indexer_ws_reconnects {}\n\
             # HELP tappay_indexer_rpc_errors Total RPC errors encountered by indexer\n\
             # TYPE tappay_indexer_rpc_errors counter\n\
             tappay_indexer_rpc_errors {}\n\
             # HELP tappay_cache_hits Username cache hits\n\
             # TYPE tappay_cache_hits counter\n\
             tappay_cache_hits {}\n\
             # HELP tappay_cache_misses Username cache misses\n\
             # TYPE tappay_cache_misses counter\n\
             tappay_cache_misses {}\n\
             # HELP tappay_rate_limited_requests Requests rejected by sliding-window rate limiter\n\
             # TYPE tappay_rate_limited_requests counter\n\
             tappay_rate_limited_requests {}\n\
             # HELP tappay_relayer_requests_accepted Gasless permit relay requests accepted\n\
             # TYPE tappay_relayer_requests_accepted counter\n\
             tappay_relayer_requests_accepted {}\n\
             # HELP tappay_relayer_requests_rejected Gasless permit relay requests rejected\n\
             # TYPE tappay_relayer_requests_rejected counter\n\
             tappay_relayer_requests_rejected {}\n\
             # HELP tappay_relayer_submissions_broadcast Gasless permit transactions broadcast to Monad RPC\n\
             # TYPE tappay_relayer_submissions_broadcast counter\n\
             tappay_relayer_submissions_broadcast {}\n\
             # HELP tappay_relayer_submission_failures Gasless permit submissions permanently failed\n\
             # TYPE tappay_relayer_submission_failures counter\n\
             tappay_relayer_submission_failures {}\n\
             # HELP tappay_relayer_rpc_errors Transient RPC errors encountered by relayer worker\n\
             # TYPE tappay_relayer_rpc_errors counter\n\
             tappay_relayer_rpc_errors {}\n\
             # HELP tappay_relayer_nonce_conflicts Shard nonce conflicts reconciled against chain pending nonce\n\
             # TYPE tappay_relayer_nonce_conflicts counter\n\
             tappay_relayer_nonce_conflicts {}\n\
             # HELP tappay_relayer_retry_attempts Gasless permit submission retries scheduled\n\
             # TYPE tappay_relayer_retry_attempts counter\n\
             tappay_relayer_retry_attempts {}\n\
             # HELP tappay_optimistic_pushes_accepted Verified two-stage optimistic pushes accepted\n\
             # TYPE tappay_optimistic_pushes_accepted counter\n\
             tappay_optimistic_pushes_accepted {}\n\
             # HELP tappay_optimistic_pushes_rejected Optimistic push requests rejected\n\
             # TYPE tappay_optimistic_pushes_rejected counter\n\
             tappay_optimistic_pushes_rejected {}\n",
            self.ws_active_connections.load(Ordering::Relaxed),
            self.ws_events_fanned_out.load(Ordering::Relaxed),
            self.indexer_head_block.load(Ordering::Relaxed),
            self.indexer_logs_processed.load(Ordering::Relaxed),
            self.indexer_ws_events.load(Ordering::Relaxed),
            self.indexer_ws_reconnects.load(Ordering::Relaxed),
            self.indexer_rpc_errors.load(Ordering::Relaxed),
            self.cache_hits.load(Ordering::Relaxed),
            self.cache_misses.load(Ordering::Relaxed),
            self.rate_limited_requests.load(Ordering::Relaxed),
            self.relayer_requests_accepted.load(Ordering::Relaxed),
            self.relayer_requests_rejected.load(Ordering::Relaxed),
            self.relayer_submissions_broadcast.load(Ordering::Relaxed),
            self.relayer_submission_failures.load(Ordering::Relaxed),
            self.relayer_rpc_errors.load(Ordering::Relaxed),
            self.relayer_nonce_conflicts.load(Ordering::Relaxed),
            self.relayer_retry_attempts.load(Ordering::Relaxed),
            self.optimistic_pushes_accepted.load(Ordering::Relaxed),
            self.optimistic_pushes_rejected.load(Ordering::Relaxed),
        )
    }
}
