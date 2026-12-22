# OpenFlux

[![CI](https://github.com/d1ff1cult0/OpenFlux/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/d1ff1cult0/OpenFlux/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

An open-source, extensible engineering platform for understanding, analysing and
simulating energy systems, from European electricity markets to individual grids.

OpenFlux is aimed first at power-systems researchers, PhD students and students,
and then at engineers and developers. The flagship workflow: open a (European)
network in the browser, run a power flow, change the network, and immediately
see the consequences.

[![The Grid workbench: a power flow on the IEEE 118-bus network, solved in the browser](web/public/screens/grid-workbench.png)](https://openflux.eu/engineer/grid)

**Try it in your browser: [openflux.eu](https://openflux.eu)**, without an account.
Or [install the command or the Python package](#install).

## Two products

**The engine**: a power-system library in Rust:

- typed, format-independent network model (`openflux-core`), per-unit throughout;
- AC power flow (Newton–Raphson, polar form) with optional generator reactive
  limits, and DC power flow (`openflux-solver`), with a prepare/solve split for
  fast repeated simulation;
- continuation power flow: maximum loading, critical bus and PV curve;
- outage screening (N-1, N-2) and load profiles as full AC solutions on all
  processors: all 2,896 single outages of a 2,383-bus network in under 3 seconds,
  all 17,205 double outages of the IEEE 118-bus network in under 1, on a 6-core
  desktop from 2017;
- import of MATPOWER cases and PSS/E RAW files (versions 32 to 35), export to
  MATPOWER, and a native JSON format (`openflux-io`);
- command-line interface `openflux`, HTTP server `openflux-server`, a Python
  package ([`crates/openflux-python`](crates/openflux-python/)) with results as
  NumPy arrays ([tour](examples/python-tour.ipynb)), and a WebAssembly build that
  runs the same code in the browser;
- validated against PYPOWER 5.1.21 (a Python port of MATPOWER) on a 26-case
  corpus, with pandapower 3.5.6 as an informational cross-check.

**The platform**: a Next.js 16 web application in [`web/`](web/), organised
in three pillars (Learn, Explore, Engineer) plus Trust:

| Page | What it does |
|---|---|
| Home | What OpenFlux is, around a live IEEE 14-bus power flow solved in the browser |
| Learn | Courses with typeset maths, worked examples, self-tests, progress and bookmarks; interactive figures compute from the same equations as the text or run the engine. First open course: *Power flow fundamentals* (CC BY 4.0, in [`content/learn`](content/learn/)) |
| Energy overview | Generation mix, prices and cross-border flows from openly licensed sources |
| Market explorer | Day-ahead prices for bidding zones whose data may be redistributed |
| Grid workbench | Load a case or import your own (MATPOWER `.m`, PSS/E `.raw` or `openflux.network` JSON), edit it, solve it in the browser (engine compiled to WebAssembly, running in a Web Worker); networks built in a lesson open here with a link back; "Copy link" shares a library case with your edits |
| Simulation lab | N-1 and N-2 outage screening, load-scaling sweeps, maximum loading (PV curves) and load profiles (a power flow for every hour of a year, from a CSV file), on library or imported networks; an experiment is a link that others can open and run, and results export as `openflux.experiment/v0` JSON |
| Test networks | A page for each of the 34 networks of the case library (IEEE 14 to 300 buses, RTS, PEGASE, Polish grid and more): data, solved power flow, source and licence, downloads as MATPOWER, JSON and CSV, and a live diagram that can be embedded in other pages |
| Forecasting lab | Transparent baseline forecasts (seasonal naive, profile mean, ridge regression) with rolling-origin backtests and empirical prediction intervals |
| Convert files | PSS/E RAW files to MATPOWER cases in the browser, without an upload, with a list of what could not be converted exactly |
| API | `/api/v1`: open energy data (day-ahead prices, generation, cross-border flows), the case library and the power-flow engine over HTTP; licence, attribution and changes in every response, restricted data never served; OpenAPI 3.1 at `/api/v1/openapi.json` |
| Validation & benchmarks | The published validation report and benchmark baseline, failures included |
| Data sources & licences | Every data source, its licence and whether it may be redistributed |

## Validation status

Measured on 2026-12-22 with `openflux-validate` against references generated
by PYPOWER 5.1.21 (tolerance 1e-10 pu on both sides).

| Formulation | Checks | Scored | Passed | Unscored (both solvers fail) |
|---|---:|---:|---:|---:|
| AC (Newton–Raphson) | 26 | 19 | 19 | 7 |
| DC | 26 | 26 | 26 | 0 |
| AC with reactive limits enforced | 26 | 16 | 16 | 10 |
| Maximum loading, loads and generation grow | 26 | 19 | 19 | 7 |
| Maximum loading, loads only grow | 26 | 19 | 19 | 7 |
| **Total** | 130 | 99 | 99 | 31 |

Validation score: **100 % (99/99 scored checks)**. A check is scored only when
the reference solver converged; cases on which neither PYPOWER nor OpenFlux
converges are reported but not counted (their stored generation does not cover
the load; `openflux balance` fixes that). The maximum loading is checked against
a different method, point-of-collapse Newton on PYPOWER's derivatives. Eight
[difficult cases](validation/README.md#difficult-cases) (99.99 % of the way to
voltage collapse, negative reactances, two islands and others) are reported apart
from the score: 36/36 scored checks pass. Largest AC errors over the core
corpus are of order 1e-9 MW/MVAr and 1e-11 degrees. The full report is
`validation/reports/latest.json` (generated, not committed); the copy shown on
the website is [`web/public/reports/validation.json`](web/public/reports/validation.json).
See [`validation/README.md`](validation/README.md) for method and tolerances.

## Speed

PyPSA users can replace `n.pf()` by `openflux.pypsa.pf(n)`: a month of hourly AC power
flows on PyPSA's German example network (585 buses) takes 0.7 s instead of 12.5 s, with
the same result tables ([how and what](crates/openflux-python/README.md#with-pypsa)).

Time per outage in an N-1 analysis from Python, every outage a full AC solution:

| | IEEE 118 buses | PEGASE 1,354 buses |
|---|---:|---:|
| `openflux.solve_outages`, 1 thread | 0.13 ms | 1.99 ms |
| `openflux.solve_outages`, 6 cores | 0.04 ms | 0.40 ms |
| pandapower `run_contingency_ls2g` (lightsim2grid), 1 thread | 0.36 ms | 2.15 ms |
| pandapower `runpp` in a loop, numba | 19.5 ms | 32.4 ms |

Intel i5-8400, pandapower 3.5.6, lightsim2grid 0.13.1, all with tolerance 1e-8 pu and
only outages that do not split the network. The time of `runpp` includes building
its model and result tables. Measure it yourself with
[`n_minus_1.py`](crates/openflux-python/benchmarks/n_minus_1.py).

## Install

With [Rust](https://rustup.rs) 1.85 or later, the command and the Python package
build from this repository in a minute or two:

```sh
cargo install --locked --git https://github.com/d1ff1cult0/OpenFlux openflux-cli
pip install "openflux-engine @ git+https://github.com/d1ff1cult0/OpenFlux#subdirectory=crates/openflux-python"
```

Then `openflux solve case.m` (or `openflux solve example:ieee118`, a built-in case), or `import openflux` in Python
([functions](crates/openflux-python/README.md),
[tour](examples/python-tour.ipynb)). There is no release yet.

### With an AI assistant

`openflux mcp` offers the studies as tools to assistants that support the
[Model Context Protocol](https://modelcontextprotocol.io). In Claude Code:

```sh
claude mcp add openflux -- openflux mcp
```

Other programs take the same in their settings:

```json
{ "mcpServers": { "openflux": { "command": "openflux", "args": ["mcp"] } } }
```

Then ask, for example: *"Take the line between buses 38 and 65 of grid.m out of service.
What is overloaded, and does it help to run generator 4 at 150 MW?"* The assistant can
describe a network, solve it with changes, screen outages, find the maximum loading and
run a load profile. The numbers come from the engine, on your computer; the tools read the
case files they are given and write none. What a tool returns is read by the assistant,
so it reaches the company that runs the model.

## Quick start: engine (Rust)

Requires Rust 1.85 or later.

```sh
cargo build --release
cargo test --workspace

# Solve a case (AC by default) and print a summary
cargo run --release -p openflux-cli -- solve validation/cases/pglib/pglib_opf_case14_ieee.m --format summary

# DC power flow, machine-readable result (openflux.powerflow-result v0)
cargo run --release -p openflux-cli -- solve validation/cases/pglib/pglib_opf_case118_ieee.m --method dc --format json

# Maximum loading and PV curve (continuation power flow); --format json or csv for the curve
cargo run --release -p openflux-cli -- cpf validation/cases/pglib/pglib_opf_case118_ieee.m

# Share the difference between generation and load over all generators, for cases whose set points do not cover it
cargo run --release -p openflux-cli -- balance validation/cases/pglib/pglib_opf_case300_ieee.m -o case300.json

# Every single-branch outage (N-1; --pairs for N-2): overloads, voltages, load cut off
cargo run --release -p openflux-cli -- screen validation/cases/pglib/pglib_opf_case118_ieee.m

# A power flow for every step of a load profile (CSV: time,load or time,load_mw,generation_mw@12, ...);
# 8,760 hours of this case take about 0.3 s on six cores
cargo run --release -p openflux-cli -- series validation/cases/pglib/pglib_opf_case118_ieee.m profile.csv

# Check a case for structural and physical problems
cargo run --release -p openflux-cli -- check validation/cases/openflux/of_5bus_edge.m

# Convert a PSS/E RAW file to a MATPOWER case, or either of them to the native JSON format
cargo run --release -p openflux-cli -- convert crates/openflux-io/tests/data/powermodels/case30.raw -o case30.m

# Run the validation corpus and compare with the committed baseline
cargo run --release -p openflux-validate -- --baseline validation/baseline.json

# HTTP API on 127.0.0.1:8650 (run from the repository root)
cargo run --release -p openflux-server
```

`openflux solve` options: `--method ac|dc`, `--tol <pu>` (default 1e-8),
`--max-iter <n>` (default 10), `--flat-start`, `--enforce-q-limits`, `--format summary|json|csv`
(`--table buses|branches|generators` for CSV),
`-o <file>`. Exit codes: 0 success, 1 usage or I/O error, 2 not converged or
numerical failure, 3 invalid network.

## Quick start: web platform

Requires Node.js 22.13 or later (the response cache uses the built-in
`node:sqlite` module; CI and the Docker image use Node 24) and Docker for the
WebAssembly build.

```sh
cargo build --release -p openflux-cli   # the case-library script uses target/release/openflux
cd web
npm ci
npm run build:wasm                      # engine -> public/engine (docker/wasm.Dockerfile)
npm run build:cases                     # validation corpus -> public/cases/*.json
npm run dev                             # http://localhost:3000
```

Without Docker, the WebAssembly step is (needs `rustup target add
wasm32-unknown-unknown` and `wasm-bindgen-cli` 0.2.130, the version pinned in
`docker/wasm.Dockerfile`), from the repository root:

```sh
cargo build -p openflux-wasm --release --target wasm32-unknown-unknown
wasm-bindgen --target web --no-typescript --out-dir web/public/engine \
  target/wasm32-unknown-unknown/release/openflux_wasm.wasm
```

The generated files in `web/public/engine/` (all except `worker.js`) and in
`web/public/cases/` are not committed. Checks: `npm run lint`,
`npm run typecheck`, `npm test`, `npm run build`. More in
[web/README.md](web/README.md).

**Environment.** Configuration lives in one `.env` file at the repository root
(copy [`.env.example`](.env.example)); it is never committed and must not be
placed in `web/` (standalone builds copy `web/.env*` into the output).
Everything is optional: without `ENTSOE_SECURITY_TOKEN` the ENTSO-E connector
is disabled. Next.js does not read the root file by itself, so export it into
the shell for development:

```sh
cd web
set -a; . ../.env; set +a
npm run dev
```

If WebAssembly is unavailable, the browser client falls back to the engine
server through `/api/engine` (`OPENFLUX_ENGINE_URL`, default
`http://127.0.0.1:8650`; start it with `cargo run --release -p openflux-server`).

## Quick start: Docker

```sh
cp .env.example .env    # optional
docker compose up --build
```

Then open http://localhost:3000 (`OPENFLUX_PORT` changes the host port).
`compose.yaml` builds two images from the `docker/` directory:
`web.Dockerfile` (web app with the WebAssembly engine and case library) and
`server.Dockerfile` (`openflux-server`, reachable only from the web container).
The root `.env` is read at runtime and never baked into an image; the response
cache is kept in a named volume. To run a public instance, follow
[deploy/README.md](deploy/README.md): TLS, operator details, data licences,
logs and backups.

## Repository map

| Path | Contents |
|---|---|
| `crates/openflux-core` | Network model, units, ids, topology, validation (no numerics, no I/O) |
| `crates/openflux-solver` | Ybus, AC Newton–Raphson, DC power flow, sparse LU wrapper |
| `crates/openflux-io` | MATPOWER and PSS/E RAW readers, MATPOWER writer, `openflux.network` JSON, result documents, JSON request API |
| `crates/openflux-cli` | `openflux` binary |
| `crates/openflux-server` | `openflux-server` HTTP API |
| `crates/openflux-wasm` | WebAssembly binding of the JSON API |
| `crates/openflux-python` | Python package (import name `openflux`; not on PyPI, where that name is an unrelated project) |
| `crates/openflux-validate` | Validation harness, `openflux-validate` binary |
| `crates/openflux-bench` | Phase benchmarks, `openflux-bench` binary |
| `validation/` | Corpus manifest, cases, oracle script, protected reference solutions, baseline |
| `benchmarks/` | Committed benchmark baseline(s) |
| `web/` | Next.js platform: views, data connectors, licence enforcement, engine client |
| `docker/`, `compose.yaml` | Container builds and compose deployment |
| `deploy/` | Guide and reverse-proxy configuration for public instances |
| `.github/` | CI workflow, issue and pull-request templates, CODEOWNERS |
| `spec/` | Mathematics, formats, incremental solving |
| `backlog/` | Machine-readable backlog |

Further reading: [ARCHITECTURE.md](ARCHITECTURE.md), [ROADMAP.md](ROADMAP.md),
[STATUS.md](STATUS.md), [spec/power-flow.md](spec/power-flow.md),
[spec/formats.md](spec/formats.md), [COMPLIANCE.md](COMPLIANCE.md).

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

## Known limitations

- Generator reactive limits are reported by default. `--enforce-q-limits` enforces them
  by switching buses from PV to PQ, as MATPOWER does, without switching back; along a PV
  curve they are not enforced.
- During a power flow the slack bus covers the whole mismatch; `openflux balance` shares
  it over the generators as a separate step.
- No control of tap changers or phase shifters and no model of HVDC lines. A two-terminal
  DC line in a PSS/E file becomes a fixed load at both ends.
- Balanced networks and steady state only: no unbalanced phases, no short circuits, no
  dynamics and no optimal power flow.
- LU fill-in grows quickly on large 2-D synthetic meshes: the 30 000-bus
  synthetic grid takes about 0.83 s end to end with a peak heap of about
  281 MB on the baseline machine (see [benchmarks/README.md](benchmarks/README.md)).
- pandapower's own importer changes some MATPOWER cases, by up to 0.21 pu in voltage on
  six corpus cases. Given an equivalent case, it agrees with PYPOWER and OpenFlux
  ([the five causes](validation/README.md)).

## Citing

[`CITATION.cff`](CITATION.cff) has the details, and GitHub turns it into BibTeX or
APA under "Cite this repository". There is no release yet, so name the commit too.
To let others repeat a result, publish the result document with it: its
`reproducibility` record holds the engine version, the solver settings and a hash of
the network. When you use a library case, cite its source as well.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), [GOVERNANCE.md](GOVERNANCE.md) and
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Security issues: [SECURITY.md](SECURITY.md).

## Licence

The software is licensed under the [Apache License 2.0](LICENSE); see also
[NOTICE](NOTICE).

Data keeps its own licence. The PGLib-OPF cases in `validation/cases/pglib/`
and `validation/cases/difficult/` are CC BY 4.0. Data fetched at runtime (Energy-Charts, SMARD, ENTSO-E,
Open-Meteo) is subject to its providers' terms; the web app withholds data that
may not be redistributed unless it runs in private data mode. The registry of
sources and licences is [`web/src/platform/registry.ts`](web/src/platform/registry.ts)
and is shown on the Data sources & licences page. None of this documentation
is legal advice.
