# AGENTS.md: guide for coding agents (canonical)

This file is the canonical guide for any coding agent (and useful for humans).
It must be enough to continue the project without conversation history.
`CLAUDE.md` points here. `web/AGENTS.md` holds a Next.js-specific note (Next.js
16 has breaking changes; read the docs in `web/node_modules/next/dist/docs/`
before writing web code) and is maintained by Next.js tooling: keep it as is.

## Repository map

| Path | What it is |
|---|---|
| `crates/openflux-core` | Network model, units, typed ids, topology, validation, structural fingerprint |
| `crates/openflux-solver` | Ybus, AC Newton–Raphson (`ac.rs`), DC (`dc.rs`), continuation (`cpf.rs`), balancing (`balance.rs`), sparse LU (`sparse.rs`), dispatch (`solution.rs`), diagnosis of a failed solve (`diagnose.rs`) |
| `crates/openflux-io` | MATPOWER reader, `openflux.network` JSON, result documents, request API (`api.rs`) |
| `crates/openflux-cli` | `openflux solve|cpf|screen|series|balance|check|diagnose|convert|mcp` |
| `crates/openflux-server` | HTTP API (`OPENFLUX_BIND`, `OPENFLUX_ROOT`) |
| `crates/openflux-wasm` | WebAssembly binding |
| `crates/openflux-python` | Python package `openflux` (PyO3, maturin; tests run with pytest, not cargo) |
| `crates/openflux-validate` | Validation harness |
| `crates/openflux-bench` | Benchmarks, synthetic grids |
| `validation/` | `corpus.json`, `cases/`, `oracle/`, `references/` (protected), `baseline.json` |
| `benchmarks/` | `baseline-macos-aarch64.json` |
| `content/learn` | Open courses (Markdown, CC BY 4.0); authoring guide in its README |
| `web/src/app` | Pages and API route handlers (`learn/`, `explore/`, `engineer/`, `trust/`) |
| `web/src/learn` | Course model, Markdown converter, store, reader, interactive components |
| `web/src/views` | Page views (Overview, Markets, GridWorkbench, SimulationLab, Forecasting, Validation, Sources) |
| `web/src/platform` | Connectors, licensing, cache, ingestion, registry, operator identity |
| `web/src/engine` | Browser engine client and format types |
| `web/public/engine/worker.js` | Engine Web Worker (the `openflux_wasm*` files beside it are generated) |
| `web/e2e` | End-to-end browser tests (Playwright, `npm run test:e2e`) |
| `web/scripts` | `build-cases.mjs`, `build-geo.mjs`, `sync-reports.mjs`, `a11y-audit.mjs`, `screenshots.mjs` (npm scripts `build:cases`, `build:geo`, `sync:reports`, `audit:a11y`, `screenshots`); `import-latex-course.mjs` (private courses, output never in the repo) |
| `docker/`, `compose.yaml` | `wasm.Dockerfile`, `web.Dockerfile`, `server.Dockerfile`; `docker compose up --build` |
| `packaging/` | `mcp/mcpb.py` (bundles and registry entry of the MCP server, run by the Release workflow), `conda-forge/recipe.yaml` |
| `.github/` | CI workflow, issue/PR templates, CODEOWNERS |
| `spec/` | `power-flow.md`, `formats.md`, `incremental.md` |
| `backlog/backlog.json` | Machine-readable backlog |
| `STATUS.md` | Current state and work log |

## Commands

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo run --release -p openflux-validate -- --baseline validation/baseline.json
cargo run --release -p openflux-bench -- --quick
cargo run --release -p openflux-cli -- solve validation/cases/pglib/pglib_opf_case14_ieee.m --format summary
cargo build --release -p openflux-cli          # needed by npm run build:cases
(cd crates/openflux-python && maturin develop --release && pytest)   # in a virtual environment
cd web && npm ci && npm run build:wasm && npm run build:cases
cd web && npm run typecheck && npm run lint && npm test && npm run build
cd web && npm run sync:reports                  # after openflux-validate / openflux-bench
```

`.github/workflows/python.yml` builds and tests the Python wheels for Linux,
macOS and Windows; `audit.yml` audits the dependencies weekly.
CI (`.github/workflows/ci.yml`) runs the Rust checks, validation, a quick
benchmark smoke run, the WebAssembly build, the web checks, `cargo audit`,
`npm audit`, and a guard that fails a pull request touching
`validation/references`, `validation/oracle`, `validation/corpus.json` or
`validation/baseline.json` unless a maintainer adds the `reference-update` label.

## Conventions

- **Units.** Inside `openflux-core` and the solvers every quantity is per unit
  on the system base (`base_mva`, bus `base_kv`); angles in radians. Field
  names carry unit suffixes (`_pu`, `_rad`, `_kv`, `_mva`). JSON documents use
  engineering units in field names (`_mw`, `_mvar`, `_deg`, `_pu`).
- **Sign conventions** follow MATPOWER: generator power positive when injected,
  load positive when consumed, shunt `g + jb` draws `|V|²(g − jb)`.
- **Ids.** `BusId`, `BranchId`, ... are dense zero-based internal indices.
  User-facing bus numbers are `Bus::external_id` and are what JSON documents use.
  Element `index` fields in results are 1-based positions.
- **Errors.** Library crates return `Result` with `thiserror` enums. Solvers
  return a converged solution or an error, never an unconverged state.
  Validation issues have stable `snake_case` codes (part of the output format).
- **No panics on user input.** Malformed files, requests and networks must
  produce errors. No `unwrap()` in library code outside tests; `expect()` only
  for internal invariants, with a message saying why it cannot fail.
- **Clippy** runs with `-D warnings`; the two workspace-level allowances in
  `Cargo.toml` are deliberate.
- **Docs.** Every public item has a doc comment. Numerical modules document
  formulation, assumptions and convergence criteria with references.
- **Web.** TypeScript strict; data reaches the UI only as `Frame` /
  `Withheld` through route handlers; every figure shows source, licence and
  data status. Charts get an accessible label and a table alternative.

## Guardrails

- **Never write an em-dash (U+2014) anywhere**: code, comments, docs,
  UI text, commit messages, PR text. Use a colon, comma, parentheses or a
  plain hyphen instead. CI fails if one appears (`git grep` check in
  `.github/workflows/ci.yml`). En-dashes in numeric ranges are allowed.
- **Never edit `validation/references/*`** by hand, and never change
  tolerances in `validation/corpus.json` to make a test pass. References come
  only from `validation/oracle/generate_references.py`; tolerance changes need
  maintainer review and a written rationale. Changing a case file invalidates
  its reference (SHA-256 check) and requires regeneration by the oracle.
- **Never overwrite `validation/baseline.json` or a benchmark baseline to hide
  a regression.** Update them only when the change is intended and explained.
- **Never commit secrets.** `.env` exists only at the repository root and is
  gitignored; `.env.example` lists variables with empty values. Never print or
  copy `.env` contents.
- **Licence enforcement must not be bypassed.** Do not serve restricted data
  in public mode, do not add an ENTSO-E document type to `ENTSOE_FREE_REUSE`
  without checking the current free re-use list and recording its version,
  and record every new source in `web/src/platform/registry.ts`.
- **Never fabricate data or results.** Synthetic data must be labelled
  `synthetic`. Quote numbers only from files produced by the tools.
- **No AI attribution in commits.** No `Co-Authored-By` lines or "generated
  with" notes in commit messages, tags, PR titles or bodies.
- Do not commit generated files (`web/public/engine/openflux_wasm*`,
  `web/public/cases/`, `validation/reports/`, `benchmarks/results/`).

## Definition of done

A change is done when all of these pass (skip the web block for Rust-only
changes and vice versa, but run validation for any engine change):

1. `cargo fmt --all --check`
2. `cargo clippy --workspace --all-targets -- -D warnings`
3. `cargo test --workspace`
4. `cargo run --release -p openflux-validate -- --baseline validation/baseline.json`
   (exit 0: no failures, no regressions)
   After a change to the Python package, a result document or the CLI, also
   run its pytest suite (`crates/openflux-python/README.md`).
5. `cd web && npm run typecheck` (`tsc --noEmit`)
6. `cd web && npm run lint`
7. `cd web && npm test` (vitest)
8. `cd web && npm run build`; after a change to the workbench, the Simulation
   lab, the engine binding or licence enforcement also `npm run test:e2e`
   (needs `build:wasm`, `build:cases` and a release build of the CLI)
9. Docs, `CHANGELOG.md` (numerical changes with before/after numbers) and
   `STATUS.md` updated.

## "Continue this project" protocol

When asked to continue work without further instructions:

1. Read `STATUS.md` and `backlog/backlog.json`.
2. Pick the item with `status: "todo"` and the highest priority (1 is
   highest) whose `depends_on` items all have `status: "done"`. Ties: the
   lowest position in the file.
3. Set its status to `"in-progress"` in `backlog/backlog.json`.
4. Implement it, meeting its `acceptance` criteria.
5. Verify with the definition of done above.
6. Set the item to `"done"` (or `"blocked"` with a reason in `notes`), and
   append a log entry to `STATUS.md`: date, item id, what changed, and a
   summary of the verification output (test counts, validation score,
   relevant benchmark numbers).
7. Commit in small logical commits (no AI attribution lines).
8. Repeat from step 1.

If an item turns out to need a human decision (licences, tolerances,
architecture), mark it `"blocked"`, explain why in `notes`, and move on.
