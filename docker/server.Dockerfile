# OpenFlux engine server (openflux-server) and CLI.
#   docker build -f docker/server.Dockerfile -t openflux-engine .
FROM rust:1.97-slim-trixie AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
# The example cases built into the command.
COPY validation/cases/pglib ./validation/cases/pglib
RUN cargo build --release --locked -p openflux-server -p openflux-cli

FROM debian:trixie-slim
RUN useradd --system --uid 10001 --home-dir /app openflux
WORKDIR /app
COPY --from=build /src/target/release/openflux-server /src/target/release/openflux /usr/local/bin/
# Case corpus, references and benchmark baseline served by the engine API.
COPY validation/corpus.json ./validation/corpus.json
COPY validation/cases ./validation/cases
COPY validation/references ./validation/references
COPY benchmarks/*.json ./benchmarks/
USER openflux
ENV OPENFLUX_BIND=0.0.0.0:8650 OPENFLUX_ROOT=/app
EXPOSE 8650
ENTRYPOINT ["/usr/local/bin/openflux-server"]
