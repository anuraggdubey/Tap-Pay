use std::{net::SocketAddr, sync::Arc};
use tappay_gateway::{
    config::GatewayConfig,
    routes::{build_router, AppState},
};
#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();
    let config = GatewayConfig::from_env().expect("Invalid gateway configuration");
    let port = config.port;
    let state = Arc::new(AppState::new(config));
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port))
        .await
        .expect("Gateway bind failed");
    tracing::info!(port, "TapPay Solana gateway listening");
    axum::serve(
        listener,
        build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    .expect("Gateway stopped");
}
