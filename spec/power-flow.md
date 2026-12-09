# Power-flow formulation

This document specifies what OpenFlux computes. The implementation is in
`crates/openflux-solver` (`ybus.rs`, `ac.rs`, `dc.rs`, `problem.rs`,
`solution.rs`) and `crates/openflux-core` (`units.rs`, `topology.rs`). The
conventions are those of MATPOWER [2] so that imported cases need no sign or
unit changes.

## 1. Per-unit system and conventions

One three-phase power base $S_\text{base}$ (`base_mva`, MVA) is used for the
whole network; each bus has a line-to-line voltage base $V_\text{base}$
(`base_kv`, kV). Derived bases:

$$Z_\text{base} = \frac{V_\text{base}^2}{S_\text{base}}\ (\Omega),\qquad
Y_\text{base} = \frac{1}{Z_\text{base}}\ (\text{S}),\qquad
I_\text{base} = \frac{S_\text{base}}{\sqrt{3}\,V_\text{base}}\ (\text{kA}).$$

Internally every power, voltage magnitude, impedance and admittance is per
unit, and every angle is in radians. Generator power is positive when
injected into the bus, load power is positive when consumed. A shunt with
admittance $g + jb$ draws $S = |V|^2 (g - jb)$, so a positive susceptance
(capacitor) injects reactive power. With per-bus voltage bases, transformers
at nominal ratio disappear; only off-nominal tap ratios remain.

## 2. Branch model

Every branch (line or transformer) uses the same π-model with series
admittance $y_s = 1/(r + jx)$, total charging susceptance $b$, and complex
tap $N = \tau e^{j\theta_\text{sh}}$ on the from side ($\tau$ = `tap_ratio`,
$\theta_\text{sh}$ = phase shift). MATPOWER's `TAP = 0` is read as $\tau = 1$.

$$
\begin{bmatrix} I_f \\ I_t \end{bmatrix} =
\begin{bmatrix} Y_{ff} & Y_{ft} \\ Y_{tf} & Y_{tt} \end{bmatrix}
\begin{bmatrix} V_f \\ V_t \end{bmatrix},
\qquad
\begin{aligned}
Y_{ff} &= \frac{y_s + j b/2}{\tau^2}, &
Y_{ft} &= \frac{-y_s}{\tau e^{-j\theta_\text{sh}}}, \\
Y_{tf} &= \frac{-y_s}{\tau e^{j\theta_\text{sh}}}, &
Y_{tt} &= y_s + j\frac{b}{2}.
\end{aligned}
$$

Out-of-service branches contribute nothing. The complex power entering the
branch is $S_f = V_f \overline{I_f}$ at the from end and $S_t = V_t
\overline{I_t}$ at the to end; losses are $S_f + S_t$.

## 3. Bus admittance matrix

$$Y = \sum_{k \in \text{branches}} C_k^\top Y^{(k)} C_k + \operatorname{diag}(g_\text{sh} + j b_\text{sh}),$$

i.e. each in-service branch adds its 2×2 block at $(f,f), (f,t), (t,f),
(t,t)$, and each in-service shunt at an energized bus adds $g + jb$ to its
diagonal. Every diagonal entry is stored even when zero, so the Jacobian
pattern always contains its diagonal blocks. Bus current injections are
$I = YV$ and complex power injections $S = V \circ \overline{YV}$.

## 4. Bus types

Stored bus kinds are PQ, PV, slack and isolated. The *effective* kinds used
by the solvers follow MATPOWER's `bustypes` rules (`crates/openflux-core/src/topology.rs`):

1. A PV or slack bus without an in-service generator is treated as PQ.
2. An island (maximal set of energized buses connected by in-service branches)
   without a slack bus promotes its first PV bus (lowest index) to slack.
   MATPOWER applies this once for the whole system; OpenFlux applies it per
   island, which is identical for single-island networks.

Every reclassification is reported as a `bus_reclassified` warning. An island
without any slack or PV bus is a validation error (`island_without_slack`).
Islands with several slack buses hold each slack at its set point
(MATPOWER semantics) and are reported (`multiple_slacks`). Isolated buses take
no part in the power flow and report $|V| = 0$.

The voltage set point of a PV or slack bus is that of the *last* in-service
generator at the bus (MATPOWER assigns set points in order); conflicting set
points are reported.

## 5. AC power flow (Newton–Raphson, polar form)

**Unknowns.** $x = (\theta_{pv}, \theta_{pq}, |V|_{pq})$, dimension
$n_{pv} + 2 n_{pq}$.

**Specified injections.** $S^\text{spec}_i = \sum P_g + jQ_g - \sum (P_d + jQ_d)$
over in-service generators and loads at energized bus $i$ (MATPOWER
`makeSbus`). Generator $Q$ at PV and slack buses is an unknown and not used.

**Mismatch.**

$$\Delta S(\theta, |V|) = V \circ \overline{Y V} - S^\text{spec},\qquad
F(x) = \begin{bmatrix} \operatorname{Re}\Delta S_{pv,pq} \\ \operatorname{Im}\Delta S_{pq} \end{bmatrix}.$$

**Jacobian.** With $I = YV$ and $\delta_{ik}$ the Kronecker delta (MATPOWER
`dSbus_dV`, polar form; Tinney & Hart [1]):

$$
\frac{\partial S_i}{\partial \theta_k} = -j V_i \overline{Y_{ik} V_k} + \delta_{ik}\, j V_i \overline{I_i},
\qquad
\frac{\partial S_i}{\partial |V_k|} = V_i \overline{Y_{ik} V_k}\,/\,|V_k| + \delta_{ik}\, \overline{I_i}\, V_i / |V_i|.
$$

$$
J = \begin{bmatrix}
\partial P_{pv,pq}/\partial\theta_{pv,pq} & \partial P_{pv,pq}/\partial|V|_{pq} \\
\partial Q_{pq}/\partial\theta_{pv,pq} & \partial Q_{pq}/\partial|V|_{pq}
\end{bmatrix},
$$

with $P = \operatorname{Re} S$, $Q = \operatorname{Im} S$. Each block has the
sparsity of the corresponding rows and columns of $Y$.

**Newton update.**

$$J(x_k)\,\Delta x = -F(x_k),\qquad x_{k+1} = x_k + \Delta x.$$

The linear system is solved with a sparse LU with partial pivoting (faer).
The symbolic analysis (fill-reducing ordering, elimination structure) is done
once per structure; each iteration performs a numeric factorization.

**Initial point.** `case_data` (default, MATPOWER `runpf`): bus voltages from
the data, with generator set points at PV and slack buses. `flat`: $|V| = 1$
and $\theta = 0$ at non-slack buses, generator set points at PV and slack
buses, slack angle from the data. A warm start replaces PQ voltages and PV
angles; PV magnitudes and slack voltages are always reset to their set points.

**Convergence criterion.** Stop when $\|F\|_\infty < \varepsilon$, checked at
the initial point and after every update. Defaults: $\varepsilon = 10^{-8}$
pu (1 W at 100 MVA, MATPOWER's default) and at most 10 iterations
(`AcOptions::default`). The request API caps `max_iterations` at 100. The
validation corpus uses $\varepsilon = 10^{-10}$ and 30 iterations, the same
as the oracle. The comparison is written so that NaN counts as not converged.

**Failure modes.** No solution is returned in any of these cases:

| Condition | Error | Result `status` |
|---|---|---|
| Iteration limit reached with $\|F\|_\infty \ge \varepsilon$ | `NotConverged` (with mismatch history and worst bus) | `not_converged` |
| $\|F\|_\infty$ not finite, or a PQ magnitude becomes $\le 0$ | `Diverged` | `diverged` |
| LU fails (structurally or numerically singular) | `Linear` | `singular_matrix` |
| Validation errors | `InvalidNetwork` | `invalid_network` |
| Reactive limits enforced and none can be met (section 6a) | `ReactiveLimitsInfeasible` | `reactive_limits_infeasible` |

No step-size control or continuation is applied.

## 6. Post-processing (generator dispatch)

Following MATPOWER `pfsoln`:

- At a slack bus the total generator active power is the computed injection
  plus local load; the first in-service generator at the bus takes the
  difference to the others' scheduled output.
- At PV and slack buses the total generator reactive power is the computed
  reactive injection plus local reactive load. Several generators at one bus
  share it in proportion to their reactive ranges when all limits are finite
  and the total range is positive, otherwise equally.
- Generators outside their reactive limits by more than $10^{-6}$ pu produce a
  `reactive_limit_violation` notice. By default **limits are not enforced**;
  see section 6a.

The per-generator split is a convention; bus totals are what the network
equations determine, and they are what the validation compares.

## 6a. Reactive-limit enforcement (PV→PQ switching)

Off by default; enabled with `AcOptions::enforce_q_limits`, the request option
`enforce_q_limits` or `openflux solve --enforce-q-limits`. The algorithm is
MATPOWER `runpf` with `ENFORCE_Q_LIMS = 1` (all violations handled at once):

1. Solve the power flow and compute every in-service generator's reactive
   output as in section 6 (`pfsoln`: bus total shared in proportion to the
   reactive ranges, at every bus, PQ buses included).
2. Generator $k$ violates a limit if $Q_k > Q_k^\max + \epsilon$ or
   $Q_k < Q_k^\min - \epsilon$, with $\epsilon = 5\cdot10^{-6}$ MVAr
   (MATPOWER `opf.violation`). Without violations the solution is final.
3. If the violating generators are exactly the remaining (not yet held)
   generators at PV and slack buses, the limits cannot be met:
   `ReactiveLimitsInfeasible`.
4. Each violating generator is held at the violated limit. Every generator at
   its bus keeps the reactive and active output just computed (the active
   output differs from the schedule only at a slack bus), and the bus becomes
   PQ. If a slack bus becomes PQ, its island promotes its first remaining PV
   bus to slack (section 4) at its current angle; this new slack absorbs the
   change in losses.
5. Solve again, warm-started from the previous solution, and repeat from 1.

Each pass holds at least one more generator, so there are at most as many
passes as generators. `max_iterations` applies to each pass; the reported
`iterations` and mismatch history cover all passes. If the slack moved, the
angles of its island are shifted at the end so that the original slack keeps
its specified angle (MATPOWER does the same). Every held generator produces a
`reactive_limit_enforced` notice and every moved slack a `slack_reassigned`
notice; `buses[].kind` reports the switched buses as `pq`.

MATPOWER refuses to move the slack when there are several slack buses;
OpenFlux applies step 4 per island, which is the same for one slack and
well-defined for several. Validation: the `ac-qlim` checks compare with
references from MATPOWER's loop around PYPOWER's Newton solver (see
`validation/README.md`).

## 7. DC power flow

Assumptions: $|V| = 1$ pu, $r \ll x$ (lossless), small angle differences
($\sin(\theta_f - \theta_t) \approx \theta_f - \theta_t$). For branch $k$
with reactance $x_k$, tap $\tau_k$ and phase shift $\varphi_k$:

$$P_{f,k} = b_k(\theta_f - \theta_t - \varphi_k),\qquad b_k = \frac{1}{x_k \tau_k}.$$

Assembling all branches (MATPOWER `makeBdc`, `dcpf`):

$$P_\text{bus} = B\theta + P_\text{shift} + G_\text{sh},\qquad
P_{\text{shift},f} \mathrel{+}= -b_k\varphi_k,\quad P_{\text{shift},t} \mathrel{-}= -b_k\varphi_k,$$

where $G_\text{sh}$ is the shunt conductance (active power drawn at 1 pu).
With slack angles $\theta_s$ fixed to their data values and $r$ the non-slack
energized buses:

$$B_{rr}\,\theta_r = P^\text{spec}_r - P_{\text{shift},r} - G_{\text{sh},r} - B_{rs}\theta_s.$$

The slack injection is $B_{s,:}\theta + P_{\text{shift},s} + G_{\text{sh},s}$.
$B_{rr}$ is not assumed symmetric positive definite (negative reactances from
series compensation are allowed), so a general sparse LU is used; it is
factorized once at prepare time. Every in-service branch needs $x \ne 0$
(`ZeroReactance` otherwise). Reactive power, voltage magnitudes and losses are
not computed.

## 8. Assumptions and limitations

- Constant-power loads; no voltage-dependent load models.
- Reactive limits are reported, and enforced only on request (section 6a);
  held generators are not released again if their bus voltage later moves
  back (MATPOWER behaviour, no PQ→PV back-switching).
- Single or multiple fixed slack buses; no distributed slack.
- No automatic tap-changer, phase-shifter or remote voltage control.
- No HVDC, no FACTS devices, balanced positive-sequence model only.
- Newton's method converges locally; heavily loaded cases or poor initial
  points may fail. Seven PGLib-OPF cases do not converge from case data in
  either OpenFlux or PYPOWER.

## References

1. W. F. Tinney and C. E. Hart, "Power flow solution by Newton's method,"
   *IEEE Transactions on Power Apparatus and Systems*, vol. PAS-86, no. 11,
   pp. 1449–1460, 1967.
2. R. D. Zimmerman, C. E. Murillo-Sánchez and R. J. Thomas, "MATPOWER:
   Steady-state operations, planning, and analysis tools for power systems
   research and education," *IEEE Transactions on Power Systems*, vol. 26,
   no. 1, pp. 12–19, 2011.
3. L. Thurner et al., "pandapower: An open-source Python tool for convenient
   modeling, analysis, and optimization of electric power systems," *IEEE
   Transactions on Power Systems*, vol. 33, no. 6, pp. 6510–6521, 2018.
4. S. Babaeinejadsarookolaee et al., "The Power Grid Library for
   benchmarking AC optimal power flow algorithms," arXiv:1908.02788, 2019.
