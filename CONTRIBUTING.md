# Contributing to OpenFlux

Thank you for considering a contribution. OpenFlux values scientific
correctness over feature count: a small change with a validation story is
worth more than a large one without. Please read [ARCHITECTURE.md](ARCHITECTURE.md)
first, and [AGENTS.md](AGENTS.md) for conventions and guardrails (they apply to
humans too).

By contributing you agree that your contribution is licensed under the Apache
License 2.0 (see [LICENSE](LICENSE)). Participation is governed by the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Setup

| Tool | Version | Needed for |
|---|---|---|
| Rust | ≥ 1.85 (workspace `rust-version`) | engine, CLI, validation, benchmarks |
| Node.js | ≥ 22.13 (`node:sqlite`; Next.js 16 alone needs ≥ 20.9) | web platform |
| Docker | recent | WebAssembly build, compose deployment |
| Python | 3.12 (references were generated with 3.12.11) | optional: regenerating reference solutions |

```sh
git clone https://github.com/d1ff1cult0/OpenFlux.git
cd OpenFlux
cargo build --release
cp .env.example .env            # optional; never commit .env
```

Web app: see [web/README.md](web/README.md) (`cargo build --release -p openflux-cli`,
then in `web/`: `npm ci`, `npm run build:wasm`, `npm run build:cases`,
`npm run dev`).

Oracle (only when adding or regenerating reference solutions):

```sh
python3 -m venv .venv-oracle
.venv-oracle/bin/pip install -r validation/oracle/requirements.txt
```

## Repository map

| Path | Contents |
|---|---|
| `crates/openflux-core` | Network model, units, ids, topology, validation (no numerics, no I/O) |
| `crates/openflux-solver` | Ybus, AC Newton–Raphson, DC power flow, sparse LU wrapper |
| `crates/openflux-io` | MATPOWER and PSS/E RAW readers, MATPOWER writer, `openflux.network` JSON, result documents, JSON request API |
| `crates/openflux-cli` | `openflux` binary |
| `crates/openflux-server` | `openflux-server` HTTP API |
| `crates/openflux-wasm` | WebAssembly binding of the JSON API |
| `crates/openflux-python` | Python package (import name `openflux`, package name `openflux-engine`; on PyPI `openflux` is an unrelated project) |
| `crates/openflux-validate` | Validation harness, `openflux-validate` binary |
| `crates/openflux-bench` | Phase benchmarks, `openflux-bench` binary |
| `validation/` | Corpus manifest, cases, oracle script, protected reference solutions, baseline |
| `benchmarks/` | Committed benchmark baseline(s) |
| `web/` | Next.js platform: views, data connectors, licence enforcement, engine client |
| `docker/`, `compose.yaml` | Container builds and compose deployment |
| `packaging/` | Bundles and registry entry of the MCP server, conda-forge recipe |
| `deploy/` | Guide and reverse-proxy configuration for public instances |
| `.github/` | CI workflow, issue and pull-request templates, CODEOWNERS |
| `spec/` | Mathematics, formats, incremental solving |
| `backlog/` | Machine-readable backlog |

Further reading: [ARCHITECTURE.md](ARCHITECTURE.md), [ROADMAP.md](ROADMAP.md),
[STATUS.md](STATUS.md), [spec/power-flow.md](spec/power-flow.md),
[spec/formats.md](spec/formats.md), [COMPLIANCE.md](COMPLIANCE.md).

## Commands

Run from the repository root unless noted.

| Purpose | Command |
|---|---|
| Format check | `cargo fmt --all --check` |
| Lints | `cargo clippy --workspace --all-targets -- -D warnings` |
| Tests | `cargo test --workspace` |
| Validation (fails on regression) | `cargo run --release -p openflux-validate -- --baseline validation/baseline.json` |
| Validation, subset | `cargo run --release -p openflux-validate -- --case case118 --case of_` |
| Benchmarks (full) | `cargo run --release -p openflux-bench -- --baseline benchmarks/baseline-macos-aarch64.json` |
| Benchmarks (smoke) | `cargo run --release -p openflux-bench -- --quick` |
| Publish reports to the website | `cd web && npm run sync:reports` |
| Web type check | `cd web && npm run typecheck` |
| Web lint | `cd web && npm run lint` |
| Web tests (vitest) | `cd web && npm test` |
| Web build | `cd web && npm run build` |

Exit codes: `openflux-validate` 4 = a scored check fails, 5 = regression
against the baseline; `openflux-bench` 6 = a phase median exceeds
baseline × `--threshold` (default 1.5). Benchmark comparisons are only
meaningful on the machine type the baseline was recorded on, and on an idle
machine.

## Adding a validation case

1. Put the case file under `validation/cases/<source>/` (MATPOWER format
   version 2). Only add data whose licence permits redistribution; record it.
2. Add an entry to `validation/corpus.json`: `id`, `path`, `format`,
   `source` (with version or commit), `license` (SPDX), `tier`, `tags`,
   `reference`.
3. Generate its reference with the pinned oracle:
   `.venv-oracle/bin/python -I validation/oracle/generate_references.py --only <id>`.
4. Run `openflux-validate`. If the case passes, update the baseline with
   `--write-baseline validation/baseline.json` in the same pull request and
   say so in the description. If it fails, open an issue with the report
   rather than adjusting anything to make it pass.
5. Use the "Validation case" issue template to propose cases you cannot add yourself.

See [validation/README.md](validation/README.md) for the full procedure.

## Contribute a solver

The validation harness is the contribution interface for numerical work. A new
solver (or a change to an existing one) is acceptable when:

- it consumes an `openflux_core::Network` and returns a
  `PowerFlowSolution` or a `PowerFlowError` (never an unconverged state as a
  solution);
- it is reachable from `openflux-validate` and passes every scored check that
  the existing solver passes, with the committed tolerances;
- its formulation, assumptions and convergence criterion are documented in
  `spec/` and in module docs, with references;
- its performance is measured with `openflux-bench` and compared with the baseline.

Capabilities that the current oracle cannot check (e.g. Q-limit enforcement)
need an extension of the oracle first; propose that in an issue.

CI (`.github/workflows/ci.yml`) runs these checks on every pull request,
plus a WebAssembly build, `cargo audit`, `npm audit` and a guard that fails
when protected validation files change without the `reference-update` label.

## Rules for numerical changes

- **Reference outputs are generated by the pinned oracle only and never edited
  by hand.** Files in `validation/references/` are protected by CODEOWNERS.
- **Tolerances change only with maintainer review** and a written rationale
  in `validation/corpus.json` and the pull request.
- **Any change to numerical behaviour is recorded in [CHANGELOG.md](CHANGELOG.md)**
  with before/after validation numbers (score, max errors) and, where relevant,
  benchmark numbers.
- Synthetic data must be labelled synthetic wherever it appears.

## Pull request checklist

- [ ] One logical change; tests added or updated.
- [ ] `cargo fmt`, `clippy -D warnings`, `cargo test` pass.
- [ ] `openflux-validate --baseline validation/baseline.json` reports no regressions.
- [ ] Web changes: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass.
- [ ] Numerical changes: CHANGELOG entry with before/after numbers; spec updated.
- [ ] New data source: licence verified and recorded in `web/src/platform/registry.ts`.
- [ ] No secrets, no `.env`, no generated files (`web/public/engine/openflux_wasm*`, `web/public/cases/`).
- [ ] Docs updated (README, spec, STATUS.md log entry for notable changes).

## Commit style

- Imperative subject line of at most about 72 characters, e.g.
  `Add reactive-limit enforcement to Newton-Raphson`.
- Body explains why, and for numerical changes includes the validation summary.
- Small, logical commits. No AI attribution or `Co-Authored-By` lines for tools.

## Writing style

- No em-dashes (U+2014) anywhere in the repository or in commit and PR text;
  use a colon, comma, parentheses or a hyphen. CI checks this.
- British or American spelling is fine; be consistent within a file.

## Releasing

Maintainers only. The *Release* workflow can be started by hand at any time to see
whether everything builds. For a release:

1. Set `version` in `Cargo.toml` (`[workspace.package]`), run `cargo check` to
   update `Cargo.lock`, set `version` and `date-released` in `CITATION.cff`, and
   turn `## [Unreleased]` of `CHANGELOG.md` into `## [x.y.z] - date`.
2. Commit, wait for CI, then `git tag vx.y.z && git push origin vx.y.z`.
3. The workflow puts programs for Linux, macOS and Windows, bundles of the MCP server
   (`.mcpb`) with their registry entry (`server.json`), Python wheels, licence texts
   and checksums in a **draft** release. Check it and publish it.
4. Publishing starts the workflow *Publish to PyPI*, which uploads the wheels and
   the source distribution of that release if the repository variable `PYPI_READY` is `true`. It needs a trusted publisher on PyPI
   (the values are at the top of `.github/workflows/publish.yml`); it can also be
   started by hand for a release that is already out. Nothing goes to crates.io.
   *Publish to the MCP registry* does the same with `server.json` if `MCP_REGISTRY_READY`
   is `true`. What to do once for the registry and for conda-forge is in
   [packaging/README.md](packaging/README.md).
5. Change the version in the install commands of `README.md`,
   `crates/openflux-python/README.md` and the install page of the website.
6. After a change to the signatures or docstrings of the Python package, run
   `python3 crates/openflux-python/reference.py` for the reference on the website; a test checks it.

## Good first issues

Look for issues labelled `good first issue`. Suitable starting points:
documentation fixes, additional `openflux check` diagnostics, unit tests for
`web/src/platform/` modules, accessibility fixes, and new openly licensed
validation cases. Ask in the issue before starting larger work so that effort
is not duplicated.
