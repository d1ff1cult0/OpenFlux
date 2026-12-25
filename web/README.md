# OpenFlux web application

Next.js 16 (App Router) application in four sections: Learn (courses),
Explore (energy overview, market explorer), Engineer (grid workbench,
simulation lab, forecasting lab) and Trust (validation & benchmarks,
data-source registry). See the repository [README](../README.md) and
[ARCHITECTURE](../ARCHITECTURE.md) for the overall design.

## Development

```sh
npm ci
npm run build:wasm      # engine → public/engine (needs Docker), or see docker/wasm.Dockerfile
cargo build --release -p openflux-cli --manifest-path ../Cargo.toml
npm run build:cases     # validation corpus → public/cases (static case library)
npm run dev             # http://localhost:3000
```

Requires Node.js 22.13 or later (the response cache uses `node:sqlite`; CI and the
Docker image use Node 24).

Without Docker, the WebAssembly step is (needs `rustup target add
wasm32-unknown-unknown` and `wasm-bindgen-cli` 0.2.130, the version pinned in
`docker/wasm.Dockerfile`), from the repository root:

```sh
cargo build -p openflux-wasm --release --target wasm32-unknown-unknown
wasm-bindgen --target web --no-typescript --out-dir web/public/engine \
  target/wasm32-unknown-unknown/release/openflux_wasm.wasm
```

The generated files in `public/engine/` (all except `worker.js`) and `public/cases/` are not
committed.

If WebAssembly is unavailable, the browser client falls back to the engine
server through `/api/engine` (`OPENFLUX_ENGINE_URL`, default
`http://127.0.0.1:8650`; start it with `cargo run --release -p openflux-server`).

Optional environment (read from the process environment; keep secrets in the
repository-root `.env`, never in `web/`, because standalone builds copy
`web/.env*` into the output):

| Variable | Purpose |
| --- | --- |
| `ENTSOE_SECURITY_TOKEN` | ENTSO-E API token (data is withheld in public mode unless openly licensed) |
| `OPENFLUX_DATA_MODE` | `public` (default) or `private` (licensee's internal use only) |
| `OPENFLUX_ENGINE_URL` | engine server for the `/api/engine` proxy (default `http://127.0.0.1:8650`) |
| `OPENFLUX_CACHE_DIR` | response cache directory (default `data/cache`) |
| `OPENFLUX_OFFLINE` | `1`: no request to any data source, only stored data |
| `OPENFLUX_INGEST`, `OPENFLUX_INGEST_INTERVAL_MS` | scheduled refresh of default views (`off` to disable; default 15 min) |
| `OPENFLUX_BACKFILL_MONTHS` | months of history archived in the background (default 24, `0` disables) |
| `OPENFLUX_OPERATOR_NAME`, `_ADDRESS`, `_EMAIL`, `_EXTRA` | legal notice and privacy contact of the deployment |
| `OPENFLUX_CONTENT_DIR` | open courses (default `../content/learn`) |
| `OPENFLUX_LEARN_PRIVATE_DIR` | directory of private courses; unset (the default) means none are served |

To load the root `.env` in development: `set -a; . ../.env; set +a; npm run dev`.

## Checks

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e       # browser tests in e2e/ on the build; first: npx playwright install chromium
npm run audit:a11y     # axe on every page and state; needs a running server (A11Y_BASE_URL, A11Y_EXTRA)
npm run screenshots    # regenerates public/screens from a running server
```

## Private courses

Study notes written in LaTeX can be read in the Learn reader without being
published. The importer converts a course folder (`main.tex`, `preamble.tex`,
`meta.json`, `chapters/*.tex`, `figures/`) with pandoc, compiles TikZ to SVG
with pdflatex and pdftocairo, and writes block JSON outside the repository:

```sh
node scripts/import-latex-course.mjs --source ~/notes/my-course --out ~/openflux-private-learn
OPENFLUX_LEARN_PRIVATE_DIR=~/openflux-private-learn npm run start
```

Section, equation, figure and table numbers follow LaTeX, references become
links, and `import-report.md` beside the output lists every construct that
was not converted. Private courses carry the author's disclaimer, are
`noindex`, and are served only where `OPENFLUX_LEARN_PRIVATE_DIR` is set.
The importer refuses to write inside the repository. `IMPORT_DEBUG=<dir>`
dumps the rewritten TeX and the label numbers.

## Layout

- `src/platform/`: data layer (types, connectors in `sources/`, licence policy, cache, quality, analytics, registry, ingestion)
- `src/app/api/`: route handlers (data, sources, engine proxy for the site itself; `v1/` is the public API, documented at `/engineer/api`, built on `src/platform/publicApi.ts`, `apiCatalog.ts` and `ratelimit.ts`)
- `src/engine/`: browser client for the WebAssembly engine (worker in `public/engine/worker.js`)
- `src/components/`, `src/views/`: design system and pages
- `src/learn/`: course model, Markdown converter, content store, reader (progress and bookmarks in localStorage), interactive components
- `scripts/`: generators for the case library, map geometry and published reports
