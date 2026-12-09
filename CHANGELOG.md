# Changelog

All notable changes to this project are documented in this file. The format
is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Numerical-behaviour changes must state before/after validation numbers
(score, maximum errors) and, where relevant, benchmark numbers.

## [Unreleased]

Content of the first release, 0.1.0.

### Added

- Pillar structure: Learn, Explore, Engineer and Trust, with permanent
  redirects from the old paths, a new shell with a mobile menu and a new
  visual identity (ADR-008, ADR-010).
- Landing page built around a live IEEE 14-bus power flow solved in the
  browser.
- Learn: `openflux.course/v0` content model (ADR-009), Markdown converter
  with strict validation, reader with chapter navigation, KaTeX maths,
  worked examples, self-tests, reading progress and bookmarks, and a mobile
  drawer. Interactive figures for per-unit conversion, three-phase phasors and
  symmetrical components, and power flow on an editable three-bus network
  solved by the engine. First open course: *Power flow fundamentals*
  (4 chapters, CC BY 4.0).
- Lessons open their network in the Grid workbench with a link back; the
  workbench and the Simulation lab link to the lessons that explain them.
- `web/scripts/import-latex-course.mjs`: converts LaTeX study notes into a
  private course outside the repository, with LaTeX numbering, linked
  references, TikZ as SVG and an import report.
- `npm run audit:a11y` covers the Learn pages; `npm run screenshots`.
- Public API `/api/v1` with documentation at `/engineer/api` and an OpenAPI
  3.1 description: day-ahead prices, generation and cross-border flows from
  the month archive, hourly weather from Open-Meteo for seven capitals (open
  licences only, HTTP 451 otherwise; licence, attribution and changes in
  every response), the case library and power flow on the engine;
  per-client rate limits with privacy-preserving keys.

### Changed

- Weather is fetched as one fixed window per location (92 days back, 7
  ahead) and cached under one key per location, refreshed hourly; before,
  each requested range and hour made its own cache entry, which was never
  removed. Old entries are deleted when the cache opens.
- Every chart has a folded data table with CSV download as its text
  alternative.

- Engine (`openflux-core`, `openflux-solver`, `openflux-io`): typed network
  model with per-unit conventions, island detection and MATPOWER bus-type
  rules applied per island; validation with stable issue codes; Ybus assembly
  with complex-tap π-model; AC Newton–Raphson in polar form with sparse LU
  (faer) and reusable symbolic analysis; DC power flow with phase shifts and
  shunt conductance; prepare/solve split with structural fingerprint and warm
  start; MATPOWER case reader; `openflux.network` v0,
  `openflux.powerflow-request` v0 and `openflux.powerflow-result` v0 formats;
  reproducibility record (engine version, method, effective options,
  `fnv1a64` network hash) on API results.
- `openflux` CLI (`solve`, `check`, `convert`), `openflux-server` HTTP API,
  `openflux-wasm` WebAssembly binding and `docker/wasm.Dockerfile`.
- Validation harness `openflux-validate` with a 26-case corpus (3
  OpenFlux-authored, 23 PGLib-OPF v23.07), PYPOWER 5.1.21 oracle with
  pandapower 3.5.6 cross-check, baseline regression detection.
  Result on 2026-12-09: score 100 % (45/45 scored checks); AC 19/19 scored
  plus 7 cases where neither solver converges (unscored); DC 26/26.
- Benchmarks `openflux-bench` with corpus and synthetic grids and a committed
  baseline for macOS aarch64.
- Web platform (Next.js 16): Energy overview, Market explorer, Grid workbench
  (engine in a Web Worker with server fallback), Simulation lab (N-1
  contingency screening, load-scaling sweep, `openflux.experiment/v0` export),
  Validation & benchmarks page, Data sources & licences page, privacy, legal
  and about pages; data connectors for Energy-Charts, ENTSO-E and Open-Meteo
  with provenance, quality reports and licence enforcement
  (`OPENFLUX_DATA_MODE`); SQLite response cache; scheduled ingestion.
- Documentation: README, architecture with decision records, roadmap,
  contribution and agent guides, specifications, compliance notes, security
  policy, governance, code of conduct, backlog.

### Changed

- Licence changed from "MIT OR Apache-2.0" to Apache-2.0 only (ADR-005).

### Known limitations

- Reactive-power limits are reported, not enforced.
- No distributed slack, tap/phase-shifter control or HVDC.
- LU fill-in limits scaling on large meshed grids (30 000-bus synthetic grid:
  0.83 s end to end, 281 MB peak heap on the baseline machine).
