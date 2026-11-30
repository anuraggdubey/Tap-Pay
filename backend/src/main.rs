use std::net::SocketAddr;
use std::sync::Arc;

use tracing::info;
use tracing_subscriber::EnvFilter;

use tappay_gateway::cache::EdgeCache;
use tappay_gateway::config::GatewayConfig;
use tappay_gateway::hub::PaymentHub;
use tappay_gateway::indexer::spawn_monad_indexer;
use tappay_gateway::metrics::GatewayMetrics;
use tappay_gateway::relayer::RelayerPool;
use tappay_gateway::routes::{build_router, AppState};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("tappay_gateway=info,tower_http=info")),
        )
        .init();

    let config = GatewayConfig::from_env();
    let metrics = Arc::new(GatewayMetrics::new());
    let hub = Arc::new(PaymentHub::new(Arc::clone(&metrics)));
    let cache = Arc::new(EdgeCache::new(&config, Arc::clone(&metrics)).await);
    let relayer = Arc::new(RelayerPool::new(
        config.monad_chain_id,
        config.relayer_shard_addresses.clone(),
        Arc::clone(&metrics),
    ));

    spawn_monad_indexer(config.clone(), Arc::clone(&hub), Arc::clone(&metrics));

    let addr = SocketAddr::from(([0, 0, 0, 0], config.port));
    let app = build_router(AppState {
        config,
        hub,
        cache,
        relayer,
        metrics,
    });

    info!(%addr, "TapPay Rust gateway listening");
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    .expect("server exited with error");
}
