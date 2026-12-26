# Validation

OpenFlux results are checked against stored reference solutions from an
independent implementation. The harness is `crates/openflux-validate`; this
directory holds its inputs.

| Path | Contents |
|---|---|
| `corpus.json` | Manifest (`openflux.corpus/v0`): solver options, tolerances with rationale, cases |
| `cases/openflux/` | Three OpenFlux-authored cases (2-bus analytical, 3-bus transformer, 5-bus edge cases) |
| `cases/difficult/` | The eight cases of the `difficult` tier and the script that computes two of them |
| `cases/pglib/` | 23 cases from PGLib-OPF v23.07 (commit `dc6be4b2f85ca0e776952ec22cbd4c22396ea5a3`), 3 to 2383 buses |
| `oracle/` | `generate_references.py` and pinned `requirements.txt` |
| `references/` | One `openflux.reference/v0` file per case. **Protected: generated only.** |
| `references/qlim/` | One `openflux.reference-qlim/v0` file per case: AC with generator reactive limits enforced. **Protected: generated only.** |
| `references/cpf/` | One `openflux.reference-cpf/v0` file per case: maximum loading and the state at the nose. **Protected: generated only.** |
| `baseline.json` | Committed check statuses for regression detection |
| `reports/` | Generated reports (gitignored) |

## Running

```sh
cargo run --release -p openflux-validate -- --baseline validation/baseline.json
cargo run --release -p openflux-validate -- --case pegase --quiet     # subset (substring match, repeatable)
(cd web && npm run sync:reports)                                       # publish to the website
```

The report is written to `validation/reports/latest.json`
(`openflux.validation-report/v0`) and a Markdown summary is printed. Exit
codes: 0 all scored checks pass and no regression; 1 usage/I/O error; 4 at
least one scored check fails; 5 regression against the baseline.

## Oracle

- **Primary: PYPOWER 5.1.21** (BSD-3-Clause), a Python port of MATPOWER that
  works directly on the MATPOWER case format, so no model conversion sits
  between the case file and the reference. Newton–Raphson, polar, full
  Jacobian, `PF_TOL = 1e-10`, `PF_MAX_IT = 30`, `ENFORCE_Q_LIMS = 0`; DC via
  `rundcpf`.
- **Case parsing: matpowercaseframes 2.1.1**, independent of the OpenFlux
  MATPOWER parser, so a parser bug in either shows up as a discrepancy instead
  of being reproduced in the reference.
- **Cross-check: pandapower 3.5.6** (`from_ppc`, π transformer model,
  `enforce_q_lims=False`), on an equivalent case that `from_ppc` converts
  without changing the model (`pandapower_case`; see "pandapower
  cross-check" below). Informational only: it never decides a pass.

- **Reactive limits (`ac-qlim`).** References with generator reactive limits
  enforced (MATPOWER `ENFORCE_Q_LIMS = 1`). PYPOWER 5.1.21's own
  `ENFORCE_Q_LIMS` fails with an `IndexError` as soon as a limit is violated
  (`runpf.py` line 212: float bus indices and an operator-precedence error in
  the test for remaining PV and slack generators), so `run_pypower_qlim` in
  the oracle runs MATPOWER's outer loop itself, line for line, around
  PYPOWER's unmodified `bustypes`, `makeYbus`, `makeSbus`, `newtonpf` and
  `pfsoln`. Each pass restarts Newton from the case-data voltages, as
  MATPOWER does; OpenFlux warm-starts from the previous pass, so agreement
  also shows that the result does not depend on the starting point. The
  cross-check is pandapower with `enforce_q_lims=True` on the same
  equivalent case; pandapower never moves the slack, so it differs exactly
  where MATPOWER switches the slack bus.

- **Maximum loading (`cpf`, `cpf-load`).** References for the continuation
  power flow. PYPOWER 5.1.21's own `runcpf` fails with the pinned scipy
  (`cpf_predictor.py` line 40), so `run_nose` finds the nose without any
  continuation: Newton's method on the point-of-collapse equations
  $F(x, \lambda) = 0$, $J^\top w = 0$, $b^\top w = 1$ (Cañizares and Alvarado,
  1993), built from PYPOWER's unmodified `makeYbus`, `makeSbus`, `dSbus_dV`
  and `d2Sbus_dV2`. Its starting point is the end of a bisection on the
  loading with PYPOWER's `newtonpf`, which is also an independent lower
  bound: a reference is written only if both agree to 1e-6, and on every
  converged case they agree to 2e-9.

All versions are pinned in `oracle/requirements.txt` (with numpy 2.4.6, scipy
1.18.1, pandas 2.3.3). References were generated with Python 3.12.11, those in
`references/cpf/` with Python 3.14.4; the versions are recorded in every reference file.

### Regenerating references

```sh
python3 -m venv .venv-oracle
.venv-oracle/bin/pip install -r validation/oracle/requirements.txt
.venv-oracle/bin/python -I validation/oracle/generate_references.py               # all cases
.venv-oracle/bin/python -I validation/oracle/generate_references.py --only of_2bus # selected ids
.venv-oracle/bin/python -I validation/oracle/generate_references.py --set qlim     # only references/qlim/
.venv-oracle/bin/python -I validation/oracle/generate_references.py --set cpf      # only references/cpf/
```

The harness adds an `ac-qlim` check for every case that has a file in
`references/qlim/` (same name as its main reference), solved with
`enforce_q_limits` and compared with the AC tolerances. A file in
`references/cpf/` adds `cpf` (loads and generation grow together) and
`cpf-load` (loads only).

Each reference stores the SHA-256 of its case file. If a case file changes
(even a comment), the harness reports `harness_error: stale reference` until
the reference is regenerated.

## Protected references

- Files in `references/` are produced only by the pinned oracle and are never
  edited by hand. CODEOWNERS requires maintainer review for `references/`,
  `corpus.json` and `oracle/`, and CI fails any pull request that changes
  `references/`, `oracle/`, `corpus.json` or `baseline.json` unless a
  maintainer adds the `reference-update` label.
- Upgrading an oracle dependency regenerates all references in one pull
  request, with the diff of the validation report explained.
- Never change a reference, a tolerance or the baseline to make a failing
  check pass. A failure is either an OpenFlux bug, an oracle issue, or a
  modelling difference; each must be explained.

## Tolerances

Both solvers stop at $\|F\|_\infty < 10^{-10}$ pu with at most 30 iterations
(`corpus.json: solver_options`, identical to the oracle). The state error is
bounded by roughly cond(J) times the residual, which for the corpus is well
below 1e-8.

| Formulation | Quantity | Tolerance (absolute) |
|---|---|---|
| AC | voltage magnitude | 1e-6 pu |
| AC | voltage angle | 1e-5 degrees |
| AC | active power (bus generation totals, branch flows both ends) | 1e-4 MW |
| AC | reactive power (bus generation totals, branch flows both ends) | 1e-4 MVAr |
| DC | voltage angle | 1e-8 degrees |
| DC | active power | 1e-6 MW |
| Maximum loading | loading parameter $\lambda_\max$ | 1e-6 |
| Maximum loading | voltage magnitude at the nose | 1e-6 pu |
| Maximum loading | voltage angle at the nose | 1e-4 degrees |
| Maximum loading | voltage direction at the nose (`nose_dvm`, largest entry 1) | 1e-5 |

The AC tolerances leave about two orders of magnitude of margin while still
detecting modelling differences (a wrong tap convention or shunt sign moves
voltages by more than 1e-3 pu). DC is a single linear solve, so its
tolerances are close to round-off. Generator quantities are compared as bus
totals because the split among several generators at one bus is a convention.

$\lambda$ is stationary at the nose, so $\lambda_\max$ is insensitive to where
exactly the nose is located, while the state there is not; the angle and
direction tolerances are therefore ten times wider than the AC angle and
voltage ones.

Changing a tolerance requires maintainer review and an updated `rationale`
in `corpus.json`.

## Scoring

A *check* is one (case, formulation) pair.

| Status | Scored | Meaning |
|---|---|---|
| `pass` | yes | OpenFlux converged and every quantity is within tolerance |
| `mismatch` | yes (fail) | OpenFlux converged but a quantity is out of tolerance |
| `solver_failed` | yes (fail) | OpenFlux failed where the reference converged |
| `harness_error` | yes (fail) | Case not loadable, or reference stale or inconsistent |
| `both_nonconvergent` | no | Neither the reference nor OpenFlux converged |
| `reference_nonconvergent` | no | OpenFlux converged where the reference did not |

Score = 100 × passed / scored. Agreement on non-convergence is not evidence
of correctness, so such checks are reported but not counted. A regression is
a check that was `pass` in the baseline and is not now, a check that
disappeared, or a lower score.

Only the `core` tier counts towards the score. The `difficult` tier runs through
the same checks with the same tolerances and is summarized on its own. The
baseline covers both, so a check of either tier that stops passing is a
regression and fails CI.

An isolated bus (type 4) has no voltage. OpenFlux reports 0 there; PYPOWER
repeats the starting value of the case file. The harness therefore expects 0 at
isolated buses instead of the number in the reference file.

## Difficult cases

| Case | Buses | Why it is hard |
|---|---:|---|
| `ofd_tie_impedance` | 6 | Bus couplers of 1e-5 pu next to lines of 0.2 to 0.6 pu |
| `ofd_negative_reactance` | 7 | Series capacitor and a three-winding star equivalent: negative reactances, no diagonal dominance |
| `ofd_two_islands` | 8 | Two islands with a slack bus each, one isolated bus |
| `ofd_long_feeder` | 80 | Radial, resistance almost three times the reactance |
| `pglib_case118_ieee_near_nose` | 118 | Loaded to 99.99 % of the way to its maximum loading (11 Newton iterations) |
| `pglib_case30_as_api` | 30 | PGLib "active power increase" variant, lowest voltage 0.82 pu |
| `pglib_case1354_pegase_api` | 1354 | PGLib "active power increase" variant, lowest voltage 0.71 pu |
| `pglib_case2853_sdet_api` | 2853 | Largest condition number (about 1.1e7, 1-norm estimate at the solution) of the PGLib cases up to 3000 buses whose power flow converges from case data |

The `ofd_` cases are synthetic, written for OpenFlux (Apache-2.0). The others are
PGLib-OPF v23.07 (CC BY 4.0) at the commit of the core cases; the near-nose case
is modified by `cases/difficult/make_cases.py`, as its header says.

Result (2026-12-22): 36 of 36 scored checks pass. Four are not scored: with
reactive limits enforced, neither solver finds a solution for the near-nose case
and `pglib_case1354_pegase_api`. For the maximum loading of `ofd_long_feeder`
(both directions) there is no reference: the oracle's two methods differ by
1.2e-8 and it accepts only a bisection that ends below the nose. The bisection
overshoots because the loads are about 0.003 pu, so a loading 1.2e-8 beyond the
nose still meets the 1e-10 pu mismatch criterion.

**Limit of double precision.** The first version of `ofd_tie_impedance` had
couplers of 1e-6 pu, and OpenFlux stopped at a mismatch of 1.2e-10 pu. PYPOWER
also fails there, depending on the load, and always at 1e-7 pu. A voltage near
1 pu is rounded to about 1e-16, and an admittance of 1e6 pu turns that into
1e-10 pu of power, the size of the criterion. With branches of such low
impedance use a looser tolerance (the default of 1e-8 pu is enough down to about
1e-7 pu), or merge the two buses.

## Current results (2026-12-22)

Score 100.0 % (99/99 scored). AC: 26 checks, 19 scored and passed, 7
`both_nonconvergent` (pglib case3_lmbd, case39_epri, case162_ieee_dtc,
case179_goc, case240_pserc, case300_ieee, case500_goc). PGLib-OPF cases are
OPF benchmarks, so their stored set points need not give a power flow that
Newton's method solves from case data; this has not been analysed per case.
DC: 26/26. AC with reactive limits enforced (`ac-qlim`): 26 checks, 16 scored
and passed, 9 `both_nonconvergent`: the seven above, plus case73_ieee_rts
(a later Newton pass fails in both) and case30_as (both
report that every remaining PV and slack generator violates a limit). In case2383wp_k a later pass fails in the reference only: OpenFlux
finds a solution within the limits in its second way (`spec/power-flow.md`, section 6a),
which is not scored. 10 of the 16 scored cases hold at least one generator (up to 135 in
case1354_pegase); the slack moves in case14_ieee, case30_ieee,
case89_pegase and case588_sdet.

Largest AC errors: Pg 1.6e-9 MW, Qg/Qf/Qt about 1.1e-9 MVAr, Pf/Pt 4.4e-10 MW,
Va 4.0e-11 degrees, Vm 1.2e-13 pu. Largest `ac-qlim` errors (all in
case57_ieee): Qg 2.8e-8 MVAr, Qf/Qt 1.5e-8 MVAr, Pg 1.4e-8 MW, Pf/Pt 1.0e-8
MW, Va 7.9e-9 degrees, Vm 1.3e-10 pu. Largest DC errors: Pg 8.2e-10 MW,
Pf 8.1e-10 MW, Va 5.7e-11 degrees.

Maximum loading: `cpf` and `cpf-load` 19/19 each; the seven cases whose base
power flow does not converge are `both_nonconvergent`. Largest errors:
$\lambda_\max$ 5.7e-11, nose voltage 3.5e-10 pu and
6.5e-08 degrees, voltage direction 6.3e-10.

**pandapower cross-check.** With `from_ppc` applied to the case file as it
is, pandapower differed from PYPOWER on six cases in maximum |ΔVm|:
case24_ieee_rts (0.038 pu), case73_ieee_rts (0.035 pu), case197_snem
(0.13 pu), case588_sdet (0.17 pu), case793_goc (0.038 pu) and case2383wp_k
(0.21 pu), and reported "no reference bus" for case500_goc. Comparing the
admittance matrices and bus types that pandapower builds with PYPOWER's
showed that every difference comes from the conversion, not from either
solver. `from_ppc` (pandapower 3.5.6) departs from the MATPOWER model in
five ways:

| # | `from_ppc` behaviour | MATPOWER | Cases affected |
|---|---|---|---|
| 1 | Tap on the high-voltage side | Tap on the from bus | 24, 73, 197, 588, 793, 2383wp (transformers whose from bus is the low-voltage side) |
| 2 | First generator at a PV or slack bus controls the voltage even if out of service; the in-service ones become fixed-output static generators and the bus PQ | A bus is PV if any generator there is in service | 588, 793 |
| 3 | Transformer `BR_B` becomes a magnetising admittance `sqrt(b² + g²)`, always inductive | `b/2` capacitive at both ends (from end divided by tap²) | 197, 2383wp |
| 4 | Slack bus without an in-service generator: no reference bus | First PV bus becomes the slack | 500 (does not converge in either) |
| 5 | Further generators at a PV bus keep their own reactive limits | Bus total shared in proportion to the ranges (matters only with reactive limits enforced) | of_5bus_edge and case5_pjm with `enforce_q_lims` (with limits not enforced it changes only the split among generators) |

Each was confirmed by removing it alone: 1 alone brings case24 and case73
to 6e-11 pu; 1 and 2 bring case588 and case793 to 1e-13 pu; 1 and 3
bring case197 and case2383wp_k to 4e-13 pu. The oracle now gives pandapower
an equivalent case (`pandapower_case`: in-service generators first, the
MATPOWER slack rule applied, transformer `BR_B` moved to bus shunts, limits
of generators at one bus merged into the first) and converts it with the from
bus as high-voltage side (`_from_bus_is_hv`). Every rewrite leaves the
MATPOWER model unchanged, and PYPOWER's results did not change when the
references were regenerated (only `cross_check` and runtimes differ). The
counts of each rewrite are recorded in `cross_check.conversion_adjustments`.

Result: pandapower agrees with PYPOWER to at most 1.1e-9 pu in |Vm| on all
19 converged AC cases, and does not converge where PYPOWER does not. With
reactive limits enforced it agrees to at most 1.3e-10 pu except on the four
cases where MATPOWER moves the slack (case14_ieee 2.1e-3 pu, case30_ieee
5.6e-3 pu, case89_pegase 1.5e-2 pu, case588_sdet 1.5e-4 pu), because
pandapower keeps the slack.

## Adding a case

1. Add the file under `cases/<source>/`. Only redistributable data; keep the
   upstream licence file alongside if there is one.
2. Add a `corpus.json` entry: `id`, `path`, `format: "matpower"`, `source`
   (with version or commit), `license` (SPDX), `tier: "core"`, `tags`,
   `reference: "references/<id>.json"`. A case that is there because it is hard
   gets `tier: "difficult"` and a `reason`.
3. Generate the reference with `--only <id>` (see above).
4. Run the harness. If the case passes, update the baseline with
   `--write-baseline validation/baseline.json` and state it in the pull
   request. If it fails, open an issue; do not adjust anything to make it pass.

## Licences of the cases

- `cases/pglib/`: IEEE PES PGLib-OPF v23.07, Creative Commons Attribution 4.0
  International (`cases/pglib/LICENSE.pglib-opf`). Reference
  [Babaeinejadsarookolaee et al., arXiv:1908.02788].
- `cases/openflux/`: authored for OpenFlux, Apache-2.0 (header comment and
  `corpus.json`).
- Reference files are derived from the cases and carry the case's licence.
