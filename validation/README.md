# Validation

OpenFlux results are checked against stored reference solutions from an
independent implementation. The harness is `crates/openflux-validate`; this
directory holds its inputs.

| Path | Contents |
|---|---|
| `corpus.json` | Manifest (`openflux.corpus/v0`): solver options, tolerances with rationale, cases |
| `cases/openflux/` | Three OpenFlux-authored cases (2-bus analytical, 3-bus transformer, 5-bus edge cases) |
| `cases/pglib/` | 23 cases from PGLib-OPF v23.07 (commit `dc6be4b2f85ca0e776952ec22cbd4c22396ea5a3`), 3 to 2383 buses |
| `oracle/` | `generate_references.py` and pinned `requirements.txt` |
| `references/` | One `openflux.reference/v0` file per case. **Protected: generated only.** |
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
  `enforce_q_lims=False`). Informational only: the conversion to pandapower's
  element model can itself introduce differences, so it never decides a pass.

All versions are pinned in `oracle/requirements.txt` (with numpy 2.4.6, scipy
1.18.1, pandas 2.3.3). References were generated with Python 3.12.11; the
versions are recorded in every reference file.

### Regenerating references

```sh
python3 -m venv .venv-oracle
.venv-oracle/bin/pip install -r validation/oracle/requirements.txt
.venv-oracle/bin/python -I validation/oracle/generate_references.py               # all cases
.venv-oracle/bin/python -I validation/oracle/generate_references.py --only of_2bus # selected ids
```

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

The AC tolerances leave about two orders of magnitude of margin while still
detecting modelling differences (a wrong tap convention or shunt sign moves
voltages by more than 1e-3 pu). DC is a single linear solve, so its
tolerances are close to round-off. Generator quantities are compared as bus
totals because the split among several generators at one bus is a convention.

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

## Current results (2026-12-09)

Score 100.0 % (45/45 scored). AC: 26 checks, 19 scored and passed, 7
`both_nonconvergent` (pglib case3_lmbd, case39_epri, case162_ieee_dtc,
case179_goc, case240_pserc, case300_ieee, case500_goc). PGLib-OPF cases are
OPF benchmarks, so their stored set points need not give a power flow that
Newton's method solves from case data; this has not been analysed per case.
DC: 26/26.

Largest AC errors: Pg 1.6e-9 MW, Qg/Qf/Qt about 1.1e-9 MVAr, Pf/Pt 4.4e-10 MW,
Va 4.0e-11 degrees, Vm 1.2e-13 pu. Largest DC errors: Pg 8.2e-10 MW,
Pf 8.1e-10 MW, Va 5.7e-11 degrees.

**pandapower cross-check.** pandapower agrees with PYPOWER to better than
1e-9 pu on most cases, but differs on case24_ieee_rts (0.038 pu),
case73_ieee_rts (0.035 pu), case197_snem (0.13 pu), case588_sdet (0.17 pu),
case793_goc (0.038 pu) and case2383wp_k (0.21 pu) in maximum |ΔVm|. It does
not converge on the same AC cases as PYPOWER, and reports "no reference bus"
for case500_goc. The cause is under investigation (backlog
`pandapower-disagreement`); OpenFlux matches PYPOWER on all of these cases.

## Adding a case

1. Add the file under `cases/<source>/`. Only redistributable data; keep the
   upstream licence file alongside if there is one.
2. Add a `corpus.json` entry: `id`, `path`, `format: "matpower"`, `source`
   (with version or commit), `license` (SPDX), `tier: "core"`, `tags`,
   `reference: "references/<id>.json"`.
3. Generate the reference with `--only <id>` (see above).
4. Run the harness. If the case passes, update the baseline with
   `--write-baseline validation/baseline.json` and state it in the pull
   request. If it fails, open an issue; do not adjust anything to make it pass.

## Licences of the cases

- `cases/pglib/`: IEEE PES PGLib-OPF v23.07, Creative Commons Attribution 4.0
  International (`cases/pglib/LICENSE.pglib-opf`). Reference
  [Babaeinejadsarookolaee et al., arXiv:1908.02788].
- `cases/openflux/`: authored for OpenFlux, Apache-2.0 per `corpus.json`.
  The header comments of these files still say "MIT OR Apache-2.0"; they will
  be updated together with a regeneration of their references (backlog
  `regenerate-of-references`).
- Reference files are derived from the cases and carry the case's licence.
