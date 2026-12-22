# OpenFlux web application (Next.js standalone) with the engine compiled to
# WebAssembly and the static case library.
#   docker build -f docker/web.Dockerfile -t openflux-web .

# 1. Rust: CLI (to convert the case corpus) and the WebAssembly engine.
FROM rust:1.97-slim-trixie AS rust
RUN rustup target add wasm32-unknown-unknown \
 && cargo install --locked wasm-bindgen-cli --version 0.2.130
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
# The example cases built into the command.
COPY validation/cases/pglib ./validation/cases/pglib
RUN cargo build --release --locked -p openflux-cli \
 && cargo build --release --locked -p openflux-wasm --target wasm32-unknown-unknown \
 && wasm-bindgen --target web --no-typescript --out-dir /out/engine \
      target/wasm32-unknown-unknown/release/openflux_wasm.wasm

# 2. Node: build the web app.
FROM node:24-trixie-slim AS web
WORKDIR /repo/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
COPY validation /repo/validation
COPY --from=rust /out/engine/ ./public/engine/
COPY --from=rust /src/target/release/openflux /usr/local/bin/openflux
# Address in link previews (src/site.ts); most pages are built once, here.
ARG OPENFLUX_SITE_URL=
RUN node scripts/build-cases.mjs /usr/local/bin/openflux /repo \
 && NEXT_TELEMETRY_DISABLED=1 npm run build

# 3. Runtime: standalone server, non-root, cache on a volume.
FROM node:24-trixie-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    OPENFLUX_CACHE_DIR=/data OPENFLUX_DATA_MODE=public \
    OPENFLUX_CONTENT_DIR=/app/content/learn
WORKDIR /app
COPY --from=web --chown=node:node /repo/web/.next/standalone ./
COPY --from=web --chown=node:node /repo/web/.next/static ./.next/static
COPY --from=web --chown=node:node /repo/web/public ./public
# Open courses (CC BY 4.0). Private study notes are never baked into the image:
# mount them read-only and set OPENFLUX_LEARN_PRIVATE_DIR (ADR-009).
COPY --chown=node:node content/learn ./content/learn
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/sources').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
