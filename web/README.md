# OpenFlux web application

Next.js 16 (App Router) application: Energy overview, Market explorer, Grid
workbench, Simulation lab, Forecasting lab, Validation & benchmarks and the
data-source registry. See the repository [README](../README.md) and
[ARCHITECTURE](../ARCHITECTURE.md) for the overall design.

## Development

```sh
npm ci
npm run build:wasm      # engine → public/engine (needs Docker), or see docker/wasm.Dockerfile
cargo build --release -p openflux-cli --manifest-path ../Cargo.toml
npm run build:cases     # validation corpus → public/cases (static case library)
npm run dev             # http://localhost:3000
```

Optional environment (read from the process environment; keep secrets in the
repository-root `.env`, never in `web/`, because standalone builds copy
`web/.env*` into the output):

| Variable | Purpose |
| --- | --- |
| `ENTSOE_SECURITY_TOKEN` | ENTSO-E API token (data is withheld in public mode unless openly licensed) |
| `OPENFLUX_DATA_MODE` | `public` (default) or `private` (licensee's internal use only) |
| `OPENFLUX_ENGINE_URL` | engine server for the `/api/engine` proxy (default `http://127.0.0.1:8650`) |
| `OPENFLUX_CACHE_DIR` | response cache directory (default `data/cache`) |
| `OPENFLUX_INGEST`, `OPENFLUX_INGEST_INTERVAL_MS` | scheduled refresh of default views (`off` to disable; default 15 min) |
| `OPENFLUX_BACKFILL_MONTHS` | months of history archived in the background (default 24, `0` disables) |
| `OPENFLUX_OPERATOR_NAME`, `_ADDRESS`, `_EMAIL`, `_EXTRA` | legal notice and privacy contact of the deployment |

To load the root `.env` in development: `set -a; . ../.env; set +a; npm run dev`.

## Checks

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

## Layout

- `src/platform/`: data layer (types, connectors in `sources/`, licence policy, cache, quality, analytics, registry, ingestion)
- `src/app/api/`: route handlers (data, sources, engine proxy)
- `src/engine/`: browser client for the WebAssembly engine (worker in `public/engine/worker.js`)
- `src/components/`, `src/views/`: design system and pages
- `scripts/`: generators for the case library, map geometry and published reports
