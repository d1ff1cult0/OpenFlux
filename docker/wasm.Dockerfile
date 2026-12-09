# Builds the OpenFlux engine for the browser (wasm32-unknown-unknown) and the
# wasm-bindgen JS glue. Used as a stage by web.Dockerfile and standalone:
#   docker build -f docker/wasm.Dockerfile --output type=local,dest=web/public/engine .
FROM rust:1.97-slim-trixie AS wasm-build
RUN rustup target add wasm32-unknown-unknown \
 && cargo install --locked wasm-bindgen-cli --version 0.2.130
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
RUN cargo build -p openflux-wasm --release --locked --target wasm32-unknown-unknown \
 && wasm-bindgen --target web --no-typescript --out-dir /out \
      target/wasm32-unknown-unknown/release/openflux_wasm.wasm

FROM scratch AS wasm
COPY --from=wasm-build /out /
