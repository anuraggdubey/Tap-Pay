# Multi-stage production Dockerfile for TapPay Rust Gateway (~20MB runtime image)
FROM rust:1.85-slim AS builder

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config ca-certificates && rm -rf /var/lib/apt/lists/*

COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

FROM debian:bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home tappay

WORKDIR /app
COPY --from=builder /app/target/release/tappay-gateway /usr/local/bin/tappay-gateway

USER tappay
EXPOSE 8080
ENV PORT=8080

ENTRYPOINT ["/usr/local/bin/tappay-gateway"]
