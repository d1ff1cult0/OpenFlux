# Architecture

OpenFlux is two products that share one contract. The **engine** is a Rust
workspace that models and solves power networks. The **platform** is a Next.js
application that presents energy data and runs the engine in the browser. They
communicate only through versioned JSON documents (see
[spec/formats.md](spec/formats.md)).

## Principles

1. **Scientific correctness over feature count.** Every numerical capability is
   validated against an independent reference before it is advertised.
2. **Open formats and interoperability over lock-in.** MATPOWER and pandapower
   are partners, not competitors; data goes in and out in documented formats.
3. **Reproducibility over opaque results.** Every result from the JSON API
   carries a `reproducibility` record: engine version, method, effective solver
   options and an `fnv1a64` hash of the input network.
4. **Good UX over exposing internals.** The UI works with documented JSON
   documents, never with solver internals.
5. **Modular architecture over one enormous application.** Crates and platform
   modules have narrow responsibilities and stable interfaces.

Coding agents are replaceable contributors, not part of the architecture. The
documentation ([AGENTS.md](AGENTS.md), [STATUS.md](STATUS.md),
[backlog/backlog.json](backlog/backlog.json)) is written so that any developer
or agent can continue the work without conversation history.

## Layers

```
            web/ (Next.js 16, TypeScript)
  views ── components ── engine client ──► Web Worker ──► openflux-wasm
    │                         │ (fallback)
    │                         └──► /api/engine ──► openflux-server
    └── /api/data, /api/sources ── platform/ (connectors, licensing, cache, ingest)
                                         │
                                         └──► Energy-Charts, ENTSO-E, Open-Meteo

            Rust workspace (crates/)
  openflux-cli   openflux-server   openflux-wasm   openflux-validate   openflux-bench
        └──────────────┴────────────────┴─────────────────┴──────────────────┘
                                   openflux-io
                                        │
                                 openflux-solver
                                        │
                                  openflux-core
```

## Crate boundaries

Dependencies point downwards only. No crate depends on a crate above it.

| Crate | Responsibility | Depends on |
|---|---|---|
| `openflux-core` | Network model (buses, branches, generators, loads, shunts), per-unit conventions, typed ids, island detection, MATPOWER bus-type rules, validation with stable issue codes, structural fingerprint. No numerics, no formats, no I/O. | `thiserror` |
| `openflux-solver` | Ybus assembly, AC Newton–Raphson, DC power flow, sparse LU (`lu.rs`; `supernodal.rs` for dense fill), batches of outages and scenarios (`batch.rs`), generator dispatch post-processing, solver errors. No file formats. | core, `faer`, `num-complex` |
| `openflux-io` | MATPOWER reader, `openflux.network` JSON, `openflux.powerflow-result` documents, the transport-independent request API (`api.rs`). | core, solver, `serde` |
| `openflux-cli` | `openflux` binary: every study as a command, and as tools for AI assistants (`openflux mcp`). | core, solver, io |
| `openflux-server` | `openflux-server` binary: synchronous HTTP API (`tiny_http`), fixed worker pool. | io, validate |
| `openflux-wasm` | Thin `wasm-bindgen` binding of `openflux_io::api` for the browser. | io |
| `openflux-validate` | Validation harness and `openflux-validate` binary; counting allocator. | core, solver, io |
| `openflux-bench` | Phase benchmarks and `openflux-bench` binary; deterministic synthetic grids. | core, solver, io, validate |

The solver core uses no threads, clocks or file system, which is what makes it
portable to `wasm32-unknown-unknown`.

## Stable formats: the engine–UI contract

The UI never sees internal sparse structures, internal indices or solver state.
It sends and receives documents:

| Format | Producer → consumer | Defined in |
|---|---|---|
| `openflux.network` v0 | MATPOWER import, CLI `convert`, `web/scripts/build-cases.mjs` → engine, UI | `crates/openflux-io/src/json.rs` |
| `openflux.powerflow-request` v0 | UI, HTTP clients → engine | `crates/openflux-io/src/api.rs` |
| `openflux.powerflow-result` v0 | engine → UI, CLI users | `crates/openflux-io/src/results.rs` |
| `openflux.experiment/v0` | Grid workbench, Simulation lab → users (download) | `web/src/views/GridWorkbench.tsx`, `SimulationLab.tsx` |
| `openflux.corpus/v0` | maintainers → validation harness | `validation/corpus.json`, `crates/openflux-validate/src/lib.rs` |
| `openflux.reference/v0` | oracle → validation harness | `validation/oracle/generate_references.py` |
| `openflux.validation-report/v0`, `openflux.validation-baseline/v0` | harness → website, CI | `crates/openflux-validate/src/report.rs` |
| `openflux.bench-report/v0` | benchmarks → website, CI | `crates/openflux-bench/src/main.rs` |

Field-level definitions and the versioning policy are in
[spec/formats.md](spec/formats.md).

## Solver pipeline

```
Network ──validate──► BusPartition ──► Ybus ──► Jacobian pattern ──► symbolic LU     (prepare)
                                                                         │
set points ──► S_spec ──► Newton loop: mismatch → Jacobian values → numeric LU → update   (solve)
                                                                         │
                                         converged state ──► pfsoln-style dispatch, flows, notices
```

- **Prepare** (`AcPowerFlow::new`, `DcPowerFlow::new`) does everything that
  depends only on structure: validation, effective bus kinds (MATPOWER
  `bustypes` rules, applied per island), Ybus, the Jacobian sparsity pattern
  and the symbolic LU analysis (for DC, the full numeric factorization of the
  reduced B matrix).
- **Solve** (`AcPowerFlow::solve`) uses the current set points and an optional
  warm start. It first compares `Network::structural_fingerprint()` with the
  one recorded at prepare time and returns `StaleStructure` if they differ.
- A solver returns either a converged solution or an error
  (`NotConverged`, `Diverged`, `Linear`, `InvalidNetwork`, ...). It never
  returns a partially converged state as a solution.

Details: [spec/power-flow.md](spec/power-flow.md) and
[spec/incremental.md](spec/incremental.md).

## Web data pipeline

```
connector (platform/sources/*.ts)
  → Frame { timestamps (UTC ms), series with units, provenance[], quality }
  → licence enforcement (platform/licensing.ts: enforce())
  → route handler (app/api/data/*)
  → view (Figure + SourceLine: licence, status, retrieval time)
```

- Every `Frame` carries `Provenance` per input: source, dataset, endpoint
  (without secrets), retrieval time, data status (`live`, `delayed`,
  `historical`, `forecast`, `derived`, `model`, `simulated`, `synthetic`) and
  the licence as stated by the source.
- `quality.ts` aligns raw points to a regular grid and reports missing points,
  gaps, duplicates and implausible values.
- `licensing.ts` classifies licence text as `open` (CC BY 4.0, CC0, public
  domain) or `restricted` (everything else, including missing statements).
  Derived data is restricted if any input is restricted. In public data mode
  (`OPENFLUX_DATA_MODE` unset or `public`) restricted frames are replaced by a
  `Withheld` notice before they leave the server.
- `registry.ts` records licence, redistribution and attribution facts per
  (provider, dataset); `/api/sources` reports the data mode, ENTSO-E status,
  cache statistics and ingestion status.

### Forecasting

`platform/forecast.ts` is a pure, dependency-free module (runs on the server,
in the browser and under vitest) with baseline models (seasonal naive 24 h and
168 h, profile mean, ridge regression on lags ≥ 24 h, calendar and optional
weather features), rolling-origin backtests that mask every target value at or
after the issue time, empirical residual-quantile intervals and metrics. Its
outputs are frames with status `model` that carry the licences of all inputs.
The route `app/api/forecast/backtest` and the Forecasting lab view use it.

### Cache and scheduled ingestion

- `cache.ts` stores raw upstream responses in SQLite (`node:sqlite`) at
  `$OPENFLUX_CACHE_DIR/responses.sqlite` (default `web/data/cache/`). Keys never
  contain secrets. Connectors request calendar-month chunks; a chunk that
  ended more than three days ago is kept indefinitely (the historical store),
  more recent chunks expire after 15 minutes (`time.ts: chunkTtl`). The HTTP client
  limits concurrency per host, spaces requests, retries 429/5xx with
  exponential backoff (honouring `Retry-After`) and enforces a timeout.
- `ingest.ts`, started from `instrumentation.ts` in the Node.js runtime, warms
  the cache with the default datasets (latest prices for open zones, last week
  of mix and flows) every `OPENFLUX_INGEST_INTERVAL_MS` (default 15 minutes).
  `OPENFLUX_INGEST=off` disables it. Only openly licensed sources are
  ingested; enforcement still happens per request.

## Engine in the browser

- `web/src/engine/client.ts` starts `web/public/engine/worker.js` as a module
  Web Worker. The worker loads `openflux_wasm.js` / `openflux_wasm_bg.wasm`
  (built by `docker/wasm.Dockerfile`) and answers `solve`, `solveMany`
  (batches for contingency screening), `importMatpower` and `version`.
- Solving happens off the main thread. Imported networks never leave the
  browser.
- If the worker cannot load (no WebAssembly), `solve` of a library network (never of an own or imported one) falls back to
  `POST /api/engine/v0/powerflow`, which proxies to `openflux-server`
  (`OPENFLUX_ENGINE_URL`). The proxy forwards only an allowlist of endpoints
  (health, case list, case, power flow, benchmark baseline) with an 8 MiB
  body limit; running the validation corpus is not proxied.

## Decision records

New architectural decisions are added here as ADR-NNN with the same structure.
A decision is changed by a new ADR that supersedes the old one, never by
silent editing.

### ADR-001: Rust for the engine core

- **Context:** The engine must be fast on networks with thousands of buses,
  numerically predictable, embeddable in a server, a CLI, Python and the browser.
- **Decision:** Write the engine in Rust (edition 2024, MSRV 1.85) as a
  workspace of small crates.
- **Consequences:** Memory safety without a garbage collector; one code path
  for native and WebAssembly. Contributors need Rust; Python access requires
  bindings (roadmap item PyO3).

### ADR-002: faer sparse LU, without rayon, for WebAssembly portability

- **Context:** Newton–Raphson needs a sparse LU with reusable symbolic
  analysis; the same code must compile to `wasm32-unknown-unknown`.
- **Decision:** Use `faer` 0.24 with `default-features = false` and only
  `std` + `sparse-linalg`. No rayon, no threads in the solver.
- **Consequences:** Pure-Rust build for every target; symbolic/numeric split
  supports incremental solving. Single-threaded factorization. Since ADR-011
  and ADR-012 only the minimum degree ordering and the dense matrix product of
  `faer` are used.

### ADR-003: Next.js and ECharts for the platform

- **Context:** The platform needs server-side data connectors (secrets,
  licence enforcement) and rich client-side views in one deployable unit.
- **Decision:** Next.js 16 (App Router, route handlers, standalone output) with
  React 19 and Apache ECharts for charts; d3 modules for the network diagram.
- **Consequences:** One TypeScript code base for UI and API. Next.js 16 differs
  from older versions; agents must read `web/node_modules/next/dist/docs/`
  (see `web/AGENTS.md`). Canvas charts need table alternatives for accessibility.

### ADR-004: SQLite response cache now; PostgreSQL/TimescaleDB + Parquet later

- **Context:** Upstream APIs are rate-limited; the platform needs a historical
  store but has no user data and a single server.
- **Decision:** Store raw upstream responses in SQLite via Node's built-in
  `node:sqlite`, keyed per whole calendar month. Closed months are kept
  permanently (historical data does not change), months that ended less than
  60 days ago expire daily so revisions of provisional data are picked up,
  and the current month expires after 15 minutes. A background backfill
  archives the last `OPENFLUX_BACKFILL_MONTHS` months (default 24) of openly
  licensed prices, mix and flows; restricted data is refused before fetching
  in public mode, so it never enters the archive. Move to
  PostgreSQL/TimescaleDB for time series and Parquet for published datasets
  when queryable or downloadable datasets are needed.
- **Consequences:** No database service to operate today; Node ≥ 22.13
  required. The archive holds provider responses, not a normalised dataset;
  migration is a backlog item.

### ADR-005: Apache-2.0 licence

- **Context:** The project wants adoption by research groups and companies and
  contributions from both, with a clear patent grant.
- **Decision:** License all code under Apache-2.0 (previously MIT OR
  Apache-2.0). Data keeps its own licence.
- **Consequences:** Explicit patent licence and NOTICE mechanism. Third-party
  data and vendored cases are listed in `NOTICE` and the source registry.

### ADR-006: Public/private data mode

- **Context:** Some sources (e.g. Energy-Charts prices for most zones, ENTSO-E
  day-ahead prices) are not licensed for public redistribution, but are useful
  to a single licensee.
- **Decision:** A server-side switch `OPENFLUX_DATA_MODE=public|private`
  (default `public`). In public mode restricted frames are withheld in the API
  layer, never in the UI.
- **Consequences:** A public deployment cannot leak restricted data through
  the API. Private mode is the operator's responsibility and must not be
  exposed publicly.

### ADR-007: Engine in the browser via WebAssembly

- **Context:** The flagship workflow (open a network, change it, see the
  consequences) needs low latency, and imported networks may be confidential.
- **Decision:** Compile the JSON API to WebAssembly and run it in a Web
  Worker; keep `openflux-server` as a fallback and for non-browser clients.
- **Consequences:** No server compute per interaction; user networks stay on
  the user's machine. The WASM bundle must be built before running the web
  app; browser memory limits large cases.

### ADR-008: Three pillars (Learn, Explore, Engineer) and pillar-based routes

- **Context:** OpenFlux grows from a data and simulation tool into a platform
  that also teaches the theory behind it. The home page opened on the energy
  overview, and a flat sidebar did not show how the parts relate.
- **Decision:** The site is organised in three pillars plus a trust section:
  `/learn` (courses), `/explore` (energy overview, market explorer),
  `/engineer` (grid workbench, simulation lab, forecasting lab) and `/trust`
  (validation and benchmarks, data sources and licences). `/` is a landing
  page that introduces the platform. Old routes (`/markets`, `/grid`, `/lab`,
  `/forecasting`, `/validation`, `/sources`) redirect permanently. Lessons
  link to preconfigured tools (`/engineer/grid?case=...`) and tools link back
  to the lessons that explain them.
- **Consequences:** URLs state where a page belongs; new tools and courses
  slot into an existing pillar without changing the navigation model.
- **Labels (2027-01-02):** The navigation now names what is inside: Tools
  (`/engineer`), Learn, Energy data (`/explore`) and Validation (`/trust`),
  with a direct link to the Python package. Engineer, Explore and Trust did
  not say that. The addresses stay as they are.

### ADR-009: Learning content as data, open and private sources kept apart

- **Context:** Learn needs structured chapters, formulas, figures, worked
  examples, self-tests and interactive demonstrations, reusable across
  courses and not tied to React pages. The author's existing study texts
  (cursus.jplessers.com, LaTeX) are derived from KU Leuven lecture slides
  and recordings and include crops of slides; they are personal study notes,
  not openly licensed.
- **Decision:** One content model (`openflux.course/v0`): a course has
  metadata (subject, licence, attribution, visibility) and chapters; a
  chapter is a tree of typed blocks (text with inline maths, display maths,
  callouts, worked examples, figures, tables, self-test questions,
  interactive components referenced by name with JSON parameters, links to
  tools). Open content is written in Markdown with directives in
  `content/learn/` and published under CC BY 4.0. Private courses are
  converted from LaTeX by `web/scripts/import-latex-course.mjs` (pandoc,
  TikZ compiled to SVG) into a directory outside the repository, named by
  `OPENFLUX_LEARN_PRIVATE_DIR`. They are served only when that variable is
  set, carry a "personal study notes" notice and the original disclaimers,
  and are marked `noindex`. Interactive components live in a registry and
  compute from the real equations or the real engine; none returns canned
  results.
- **Consequences:** The public repository and the public deployment never
  contain the KU Leuven-derived material. Making a private course public is a
  deliberate decision about rights, not a configuration accident.

### ADR-010: Visual identity

- **Context:** The first interface (beige ground, uppercase labels, identical
  square panels) looked generic and worked poorly on phones. The second had a
  dark header for Engineer only and heavy black rules, which made the site look
  like several.
- **Decision:** Minimal and the same everywhere: one light header, one centred
  column of 1240 px (`--page-width`; the workbench alone uses the whole window),
  thin rules, and pictures of real results instead of decoration. Cool neutral
  surfaces (paper #FFFFFF, ground #F6F7F9, rule #DFE4E9, ink #16202A), one accent
  (verdigris #0B6E69, the patina of copper conductors) and a signal yellow
  (#E8B100) used only as a fill. Archivo (variable width) for interface and
  headings, Source Serif 4 for reading text in Learn, IBM Plex Mono only for code
  and records. Sentence case labels.
- **Consequences:** Colour tokens live in `globals.css` and every status
  colour is checked for 4.5:1 contrast (`npm run audit:a11y`). The pictures in
  `web/public/screens/` are taken from the running site (`npm run screenshots`)
  and have to be renewed when a page changes visibly.

### ADR-011: Column LU for power networks, supernodal LU for dense fill

- **Context:** The factors of a transmission-network Jacobian stay very sparse
  (4 to 8 multiplications per entry of L in the PGLib cases), and a Newton
  solve or an outage screening factorizes the same pattern many times. The
  general-purpose LU of `faer` (ADR-002) chooses its ordering for unsymmetric
  matrices and searches for pivots every time.
- **Decision:** `openflux-solver` has its own left-looking LU in the manner of
  KLU: minimum degree ordering of A + A^T, preference for the diagonal pivot,
  and refactorization with the pivots of the previous matrix, checked against a
  pivot threshold and repeated with pivoting if that fails. If the ordering
  predicts more than 60 multiplications per entry of L, `faer` factorizes the
  matrix as before (superseded by ADR-012).
- **Consequences:** On Linux x86_64 (i5-8400) an AC solve of the PGLib cases
  from start to end takes 0.35 to 0.5 of the time it did, and large synthetic
  meshes, which stay with `faer`, need about the same time as before. The
  exception is the DC preparation of the 10,000-bus mesh, just below the
  limit, which went from 29 to 45 ms. About 300 lines of numerical code to maintain,
  tested on random matrices that need pivoting. The convergence test of
  Newton's method uses the full mismatch, so a poor pivot can cost an iteration
  but not accuracy.

### ADR-012: Own supernodal LU on the minimum degree ordering

- **Context:** Matrices with heavy fill went to the sparse LU of `faer`, which
  orders for the pattern of A^T A and reserves room for any pivot. On the
  30,000-bus synthetic mesh one factorization took 250 ms and the solve 291 MB,
  although the minimum degree ordering of ADR-011 already predicts moderate
  factors (2.65 million entries of L).
- **Decision:** `supernodal.rs` is a multifrontal LU on that ordering. Its
  dense blocks have a fixed size, pivots are taken only within a block, and the
  matrix product of `faer` does the bulk of the arithmetic. If a block has no
  acceptable pivot, the column method of ADR-011 factorizes the matrix with free
  pivoting. The limit between the methods is 25 multiplications per entry of L,
  where refactorizations take about the same time. Nested dissection was not
  added: the target of roadmap item M7 was within reach without it.
- **Consequences:** On Linux x86_64 (i5-8400) the AC solve of the 30,000-bus
  mesh from start to end went from 1.87 to 0.64 s and from 291 to 105 MB peak
  heap, that of the 10,000-bus mesh from 341 to 149 ms. Cases below the limit, all
  validation cases among them, are factorized as before. `faer` remains for the
  ordering and the dense product. A matrix with heavy fill that needs pivots from
  outside its blocks costs a failed attempt and a slower column factorization.
