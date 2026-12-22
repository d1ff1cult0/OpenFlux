# Roadmap

The first release should be remarkably focused: a power-flow engine that is
demonstrably correct, a browser workflow that makes it useful within minutes,
and documentation that lets others build on it. Breadth comes later.

Machine-readable tasks live in [backlog/backlog.json](backlog/backlog.json);
the current state is in [STATUS.md](STATUS.md).

## Phases

### Phase 1: Prove it works (mostly done)

Engine (AC Newton–Raphson, DC), MATPOWER import, native JSON formats,
validation against PYPOWER on 26 cases (100 % of scored checks), phase
benchmarks with a committed baseline, browser engine via WebAssembly, and the
documentation set (architecture, specs, contribution and agent guides).

Remaining: branch protection that requires the CI checks and code-owner
review.

### Phase 2: Make it visible

A public deployment of the platform, two or three reproducible demos (e.g.
N-1 screening of a PEGASE case, loadability sweep of the IEEE 118-bus system),
and technical articles on the validation method and the incremental solver.
Each article links to an `openflux.experiment/v0` file that reproduces its
figures.

### Phase 3: Real users

**Key milestone: one external research group uses OpenFlux to perform a real
task within six months of the first release.** This matters more than stars or
downloads. It means listening to that group, fixing what blocks them, and
documenting their workflow as a tutorial.

### Phase 4: Ecosystem

Python bindings, pandapower interoperability, contributed solvers that pass the
validation harness, additional data connectors, and more maintainers.

## Milestones

Each milestone is independently testable. Acceptance criteria are the
definition of done in addition to the general one in [AGENTS.md](AGENTS.md).

### M1: CI pipeline hardening
- Done: `.github/workflows/ci.yml` runs fmt, clippy `-D warnings`, tests,
  validation against the baseline, a quick benchmark smoke run, the
  WebAssembly build, web lint/typecheck/tests/build, `cargo audit`,
  `npm audit`, and fails pull requests that touch protected validation files
  without the `reference-update` label.
- Done: scheduled weekly audit runs (`.github/workflows/audit.yml`).
- Remaining: branch protection on `main` requiring these checks and
  code-owner review.

### M2: Reactive-limit enforcement (PV→PQ switching)
- Option `enforce_q_limits` in `AcOptions`, the request API and the CLI.
- Outer loop that converts PV buses violating Q limits to PQ at the limit,
  following PYPOWER `runpf` with `ENFORCE_Q_LIMS=1`.
- Oracle generates a second reference set with `ENFORCE_Q_LIMS=1`; all scored
  cases agree within the existing AC tolerances.
- Default behaviour (limits reported, not enforced) unchanged; documented in
  `spec/power-flow.md` and the CHANGELOG with before/after validation numbers.

### M3: Continuation power flow
- Predictor–corrector continuation along a load/generation direction with
  arc-length parameterisation; returns the nose point and the PV curve.
- Validated against MATPOWER/PYPOWER-compatible CPF results on at least the
  IEEE 14, 30 and 118-bus cases (maximum loading parameter within 1e-4).
- The Simulation lab sweep can use it instead of fixed steps.
- Done 2026-12-22 (reactive limits along the curve are not enforced).

### M4: Python bindings (PyO3)
- `openflux` Python package exposing load, solve (AC/DC), check and convert,
  with results as the same JSON documents and NumPy arrays.
- Wheels for Linux, macOS and Windows built in CI; the validation corpus can be
  run from Python with identical results.
- Done 2026-12-22, except publishing: the PyPI name `openflux` belongs to an
  unrelated project, so the distribution is called `openflux-engine` for now.

### M5: pandapower import/export
- Convert pandapower nets to and from `openflux.network` for the element types
  OpenFlux models; unsupported elements are reported, never dropped silently.
- Round-trip tests on the corpus; power-flow agreement with pandapower within
  the AC tolerances on converted cases.
- The six cases where pandapower and PYPOWER disagree are explained in
  `validation/README.md`.

### M6: Known-difficult case collection
- A second corpus tier (`tier: "difficult"`) with ill-conditioned, heavily
  loaded and multi-island cases, each with a documented reason for inclusion
  and licence.
- The report shows this tier separately; it does not change the core score.

### M7: Fill-reducing ordering improvements
- Evaluate AMD/COLAMD/nested-dissection orderings for the Jacobian.
- Target: `ac_end_to_end` on `synthetic_grid_200x150` at most 0.5 s and peak
  heap at most 150 MB on the baseline machine, with no regression above 1.1×
  on any corpus case. Baseline updated in the same pull request.

### M8: Live simulation over WebSocket
- Server endpoint that keeps a prepared `AcPowerFlow` per session and accepts
  set-point changes, returning results with warm start.
- Latency for a set-point change on PEGASE 1354 below 20 ms server-side.

### M9: Persistent storage (ADR-004 phase 2)
- PostgreSQL/TimescaleDB for ingested time series; Parquet export of
  openly licensed datasets with provenance and licence metadata.
- New ADR records the switch; the SQLite cache remains for raw responses.

### M10: Elia connector
- Licence of each Elia Open Data dataset verified and recorded in
  `registry.ts` before any code is merged.
- Connector produces frames with provenance and quality; withheld in public
  mode unless verified open.

### M11: Forecasting lab extensions
- The first version provides baselines (seasonal naive, profile mean, ridge
  regression), rolling-origin backtests and empirical residual-quantile
  intervals. Extensions: weather covariates from *issued* forecasts instead of
  analyses (removing the perfect-foresight optimism), calibration reporting
  per horizon, and stronger reference models only once the baselines are
  documented.
- Every forecast frame has status `model` and carries the licences of all inputs.

### M12: Fusion workbench (architecture placeholder only)
- Reserve module boundaries for coupling energy-system models; **no UI until a
  real, validated model exists**.

## Not planned for the first release

Optimal power flow, unit commitment, dynamic simulation, three-phase
unbalanced distribution modelling, user accounts. Each would need its own
validation story before it is considered.
