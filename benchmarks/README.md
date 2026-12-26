# Benchmarks

`openflux-bench` (`crates/openflux-bench`) measures the wall time and peak heap
of each phase of a power-flow computation on corpus cases and on synthetic
grids, and compares the results with a committed baseline.

## Phases

| Phase | What is timed |
|---|---|
| `parse_matpower` | Reading and converting the `.m` file (corpus cases) |
| `network_construction` | Building the synthetic network (synthetic cases) |
| `validate` | `openflux_core::validate` |
| `ybus_assembly` | `Ybus::build` |
| `ac_prepare` | `AcPowerFlow::new` (validation, Ybus, Jacobian pattern, symbolic LU) |
| `ac_solve_prepared` | `AcPowerFlow::solve` from case data on a prepared solver |
| `ac_end_to_end` | `solve_ac` (prepare + solve) |
| `ac_resolve_after_load_change_warm` | Prepared solve after +5 % on the first load, warm-started from the previous solution |
| `ac_resolve_after_load_change_scratch` | `solve_ac` on the same changed network |
| `dc_prepare` | `DcPowerFlow::new` (includes the numeric factorization) |
| `dc_solve_prepared` | `DcPowerFlow::solve` on the changed network |

## Methodology

- Each phase runs once untimed (warm-up), once more to record peak heap
  (counting global allocator from `openflux-validate`), then repeatedly:
  at least 3 repetitions and until a time budget per phase is spent (0.5 s;
  0.05 s with `--quick`), capped at 200 repetitions (100 for parsing and
  construction, 500 for `dc_solve_prepared`).
- Reported: median and minimum wall time, number of repetitions, peak heap bytes.
- AC options: defaults (tolerance 1e-8 pu, at most 10 iterations, case-data start).
- Corpus cases: `pglib_opf_case118_ieee`, `pglib_opf_case1354_pegase`,
  `pglib_opf_case2383wp_k` (`--quick`: case118 only).
- **Synthetic grids are synthetic**: deterministic `w × h` meshed grids of
  110 kV buses with fixed-seed (42) pseudo-random line parameters and loads,
  one central slack bus, and PV generators on a regular lattice supplying 90 %
  of the load (`synthetic.rs`). They model no real system and are labelled
  `synthetic` in every report. Sizes: 32×32, 100×100, 200×150 (`--quick`: 32×32).
- A single solve is single-threaded (batches are not measured here); `machine.threads` records the available
  parallelism only.

## Running

Run from the repository root (case paths are relative).

```sh
cargo run --release -p openflux-bench                                  # full run -> benchmarks/results/latest.json
cargo run --release -p openflux-bench -- --quick                       # smoke run for CI
cargo run --release -p openflux-bench -- --baseline benchmarks/baseline-macos-aarch64.json --threshold 1.5
cargo run --release -p openflux-bench -- --write-baseline benchmarks/baseline-<os>-<arch>.json
(cd web && npm run sync:reports)                                       # publish baselines to the website
```

A phase regresses when its median exceeds baseline × `--threshold` (default
1.5); the tool then exits with code 6. It warns when the baseline was recorded
on a different OS/architecture. Timings are only comparable on the same
machine type and on an idle machine: a `--quick` run on a heavily loaded
machine has been observed at 2–3× the baseline medians. CI therefore runs
`--quick` as a smoke test only, without `--baseline`; timing regressions are
checked on the baseline machine.

The workspace also defines a `bench-release` profile (thin LTO, one codegen
unit); the committed baseline records `profile: "release"`.

## Baseline

`baseline-macos-aarch64.json`: macOS, aarch64, 8 available threads, release
build. Selected medians:

| Case | Kind | Buses | NR iterations | AC end to end | Warm re-solve | DC prepared solve | Peak heap (AC end to end) |
|---|---|---:|---:|---:|---:|---:|---:|
| pglib_opf_case118_ieee | corpus | 118 | 4 | 0.389 ms | 0.111 ms | 0.017 ms | 0.19 MB |
| pglib_opf_case1354_pegase | corpus | 1354 | 5 | 9.42 ms | 2.77 ms | 0.216 ms | 2.3 MB |
| pglib_opf_case2383wp_k | corpus | 2383 | 5 | 18.6 ms | 5.90 ms | 0.299 ms | 3.9 MB |
| synthetic_grid_32x32 | synthetic | 1024 | 3 | 23.2 ms | 13.5 ms | 0.173 ms | 5.2 MB |
| synthetic_grid_100x100 | synthetic | 10000 | 4 | 140 ms | 30.2 ms | 2.05 ms | 74 MB |
| synthetic_grid_200x150 | synthetic | 30000 | 6 | 829 ms | 128 ms | 6.15 ms | 281 MB |

The 2-D synthetic meshes show the main scaling limit: LU fill-in. The
30 000-bus grid has a Jacobian of dimension 58 798 with 574 364 structural
nonzeros, and 2.65 million entries in L with the minimum degree ordering.

The baseline above is older than the engine's own LU (ADR-011 and ADR-012 in
[`ARCHITECTURE.md`](../ARCHITECTURE.md)) and has to be recorded again on the same
machine. Measured on 2026-12-26 on Linux x86_64 (Intel i5-8400, shared with other
work), before and after ADR-012 in turn, three runs each; the median of the three
medians, with their range:

| Synthetic grid | AC end to end before | after | Warm re-solve before | after | Peak heap before | after |
|---|---:|---:|---:|---:|---:|---:|
| 32x32 | 13.0 (12.5-13.7) ms | 7.4 (7.0-8.6) ms | 8.1 (7.8-9.4) ms | 2.7 (2.5-3.2) ms | 3.2 MB | 2.9 MB |
| 100x100 | 341 (317-457) ms | 149 (127-157) ms | 77 (67-91) ms | 25 (23-30) ms | 78 MB | 32 MB |
| 200x150 | 1871 (1823-2093) ms | 635 (630-738) ms | 286 (282-373) ms | 115 (115-171) ms | 292 MB | 105 MB |

## Against pandapower and PyPSA

The comparison on the front page of the website is
[`web/public/reports/comparison.json`](../web/public/reports/comparison.json), typed over
from the output of the three scripts that it names. They need `pandapower[performance]`, `simbench` and
`pypsa`. Run them on an idle machine and update the file, its date and the table in the
[README](../README.md#speed) together.
