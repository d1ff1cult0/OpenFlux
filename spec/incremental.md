# Incremental solving

Repeated simulation (contingency screening, sweeps, interactive editing) solves
many networks that differ only slightly. OpenFlux splits each solver into a
*prepare* step that depends only on the network structure and a *solve* step
for the current set points, and lets a solve start from a previous solution.

## Prepare / solve split

| Step | AC (`AcPowerFlow`) | DC (`DcPowerFlow`) |
|---|---|---|
| `new(&net)` (prepare) | validation; effective bus kinds; Ybus; per-branch admittances; Jacobian sparsity pattern and the map from Ybus entries to Jacobian entries; symbolic LU analysis | validation; effective bus kinds; B matrix; phase-shift and shunt-conductance injections; **numeric** LU of $B_{rr}$ |
| `solve(&net, …)` | specified injections from current set points; initial point (or warm start); Newton loop with one numeric LU per iteration, with the pivots of the previous one where they serve; dispatch and flows | right-hand side from current set points; one forward/backward substitution; flows |

`solve_ac` and `solve_dc` are convenience functions that prepare and solve in
one call.

With reactive limits enforced ([section 6a](power-flow.md)), the passes after the first differ in
the bus kinds only. They keep Ybus and use one Jacobian that has a row and a column for the
angle and the magnitude of every bus. The equation of an angle or magnitude that is known in a pass is
$\Delta x = 0$, with zeros elsewhere in its row and column, so the steps of the others
are those of the smaller system. Its pattern and symbolic analysis are made once, when a first
generator reaches a limit, and serve all passes and all outages that keep the pattern of Ybus. The
pivots of one factorization are tried first for the next.

## Structural fingerprint

`Network::structural_fingerprint()` (`crates/openflux-core/src/network.rs`)
is a 64-bit FNV-1a hash over the exact bit patterns of:

- `base_mva`;
- the number of buses and each bus kind;
- the number of branches and, per branch, from/to index, `r_pu`, `x_pu`,
  `b_pu`, `tap_ratio`, `phase_shift_rad`, `in_service`;
- the number of shunts and, per shunt, bus index, `g_pu`, `b_pu`, `in_service`;
- the number of generators and, per generator, bus index and `in_service`.

Loads, generator set points (`p_pu`, `q_pu`, `vm_setpoint_pu`), limits, bus
initial voltages, bus voltage limits, branch ratings and names are excluded.
A prepared solver records the fingerprint; `solve` recomputes it and returns
`PowerFlowError::StaleStructure` if it differs, so a stale structure can never
be used silently. The hash is deterministic across platforms; a collision
would require two different structures with equal 64-bit hashes.

## What invalidates what

"Re-prepare" means the current implementation requires a new
`AcPowerFlow::new` / `DcPowerFlow::new`. Where the mathematics would allow
more reuse than the implementation does, the column "Minimum necessary" says so.

| Change | Fingerprint changes? | Ybus | Symbolic LU (AC) | Numeric LU | Warm start usable? | Minimum necessary |
|---|---|---|---|---|---|---|
| Load P/Q, load added/removed/switched | no | reuse | reuse | every iteration (AC); reuse (DC) | yes | - |
| Generator P, Q (at PQ buses), voltage set point | no | reuse | reuse | every iteration (AC); reuse (DC) | yes (PV magnitudes are reset to set points) | - |
| Generator Q/P limits | no | reuse | reuse | - | yes | limits are only reported, or enforced in passes that keep Ybus (above) |
| Bus initial voltage | no | reuse | reuse | - | yes | affects only the starting point without warm start |
| Branch rating | no | reuse | reuse | - | yes | affects only `loading_percent` |
| Branch r, x, b, tap, shift | yes | re-prepare | re-prepare | re-prepare | yes | Ybus values and numeric LU only; pattern unchanged |
| Shunt g, b or status | yes | re-prepare | re-prepare | re-prepare | yes | Ybus diagonal values only (DC: only $G_\text{sh}$ matters) |
| Branch switched in/out | yes | re-prepare | re-prepare | re-prepare | yes, if the bus count is unchanged | pattern changes; islands may change |
| Generator switched in/out or moved | yes | re-prepare | re-prepare | re-prepare | yes | bus partition may change (PV↔PQ, slack promotion) |
| Bus kind changed | yes | re-prepare | re-prepare | re-prepare | yes | Jacobian dimension changes |
| Bus or branch added/removed | yes | re-prepare | re-prepare | re-prepare | only if the bus count is unchanged (warm-start length must equal the number of buses) | - |
| `base_mva` | yes | re-prepare | re-prepare | re-prepare | yes | all per-unit values change |

## Batches

`openflux_solver::batch` solves many variants of one network and spreads them
over threads. Results do not depend on the number of threads: every variant
starts from the solution of the base network, never from another variant.

- `solve_scenarios`: other load and generator powers. One preparation serves
  all; each solve starts with the voltages and the pivots of the base solution.
- `solve_outages`: branches taken out of service, one or more at a time. If the
  ends of each branch are still connected without it, bus kinds and ordering
  cannot change: the entries of Ybus at those buses are summed again, and
  the pattern keeps explicit zeros. Otherwise the variant is prepared anew,
  and is an `InvalidNetwork` error if a part with load has no source left.

- `screen_outages`: the same for AC or DC, with parts that are left without
  supply set aside instead of failing the outage (`openflux screen`,
  `openflux.screening-result`).

A variant that does not converge from the base solution is tried again from the
initial point of the options. The base network need not have a solution itself.

Warm-start rules (`AcPowerFlow::solve`): the vector must have one finite
complex voltage per bus. PQ buses take the warm-start voltage; PV buses take
the warm-start angle and their set-point magnitude; slack and isolated buses
keep their specified values.

In the browser, the outage experiments of the Simulation lab use
`screen_outages` in several Web Workers, each with one thread. The load-scaling
sweep and the Grid workbench send independent requests (each one prepares and
solves from case data).

## Measured benefit

From `benchmarks/baseline-macos-aarch64.json` (macOS aarch64, release build,
medians), recorded on 2026-12-09 with the factorization used before ADR-011.
"Warm re-solve" is `AcPowerFlow::solve` on a prepared solver after a
+5 % change of the first load, warm-started from the previous solution.
"From scratch" is `solve_ac` on the same changed network (prepare + solve from
case data). The ratio combines two effects: skipping prepare and needing fewer
Newton iterations from a good starting point.

| Case | Buses | AC prepare | AC solve (prepared, cold) | AC end to end | Warm re-solve | From scratch | Ratio |
|---|---:|---:|---:|---:|---:|---:|---:|
| pglib_opf_case118_ieee | 118 | 0.126 ms | 0.191 ms | 0.389 ms | 0.111 ms | 0.359 ms | 3.2× |
| pglib_opf_case1354_pegase | 1354 | 2.47 ms | 6.41 ms | 9.42 ms | 2.77 ms | 8.97 ms | 3.2× |
| pglib_opf_case2383wp_k | 2383 | 4.10 ms | 14.1 ms | 18.6 ms | 5.90 ms | 18.6 ms | 3.2× |
| synthetic_grid_32x32 (synthetic) | 1024 | 2.34 ms | 20.5 ms | 23.2 ms | 13.5 ms | 22.7 ms | 1.7× |
| synthetic_grid_100x100 (synthetic) | 10000 | 21.4 ms | 116 ms | 140 ms | 30.2 ms | 145 ms | 4.8× |
| synthetic_grid_200x150 (synthetic) | 30000 | 70.6 ms | 781 ms | 829 ms | 128 ms | 838 ms | 6.5× |

DC: prepare (including the numeric factorization) versus a prepared solve:
PEGASE 1354: 1.78 ms vs 0.216 ms; Polish 2383wp: 3.15 ms vs 0.299 ms;
synthetic 30 000 buses: 62.5 ms vs 6.15 ms.

With the present factorization, on Linux x86_64 (i5-8400, 2026-12-22, before
and after on the same machine):

| Case | AC end to end, before | after | Warm re-solve, before | after |
|---|---:|---:|---:|---:|
| pglib_opf_case118_ieee | 0.784 ms | 0.397 ms | 0.261 ms | 0.139 ms |
| pglib_opf_case1354_pegase | 14.3 ms | 5.45 ms | 4.21 ms | 1.84 ms |
| pglib_opf_case2383wp_k | 29.0 ms | 10.2 ms | 9.04 ms | 3.43 ms |
| synthetic_grid_32x32 (synthetic) | 36.5 ms | 11.7 ms | 22.5 ms | 7.46 ms |
| synthetic_grid_100x100 (synthetic) | 307 ms | 318 ms | 66.9 ms | 66.9 ms |
| synthetic_grid_200x150 (synthetic) | 1765 ms | 1793 ms | 276 ms | 280 ms |

All 2,896 single outages of the Polish 2,383-bus case take 7.8 s on one thread
and 1.8 s on six.

On the large synthetic grids the Newton solve dominates end-to-end time (781 of
829 ms on the 30 000-bus grid, 6 iterations from case data), so needing fewer
iterations from a warm start pays off most there. A phase-level split of the
solve into Jacobian assembly and factorization is not yet measured.
