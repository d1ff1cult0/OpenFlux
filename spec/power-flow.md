# Power-flow formulation

This document specifies what OpenFlux computes. The implementation is in
`crates/openflux-solver` (`ybus.rs`, `ac.rs`, `cpf.rs`, `dc.rs`,
`problem.rs`, `solution.rs`) and `crates/openflux-core` (`units.rs`, `topology.rs`). The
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

The linear system is solved with a sparse LU with threshold partial pivoting
(`crates/openflux-solver/src/lu.rs`). The fill-reducing ordering is computed
once per structure. The first iteration chooses the pivots; later iterations
reuse them, and choose anew if a pivot has become smaller than $10^{-6}$ times
the largest entry of its column. Matrices with heavy fill (more
than 25 multiplications per entry of $L$, as for large regular meshes) are
factorized with dense blocks (`crates/openflux-solver/src/supernodal.rs`). There
every iteration chooses its pivots within a block, at least $10^{-3}$ times the
largest entry of their column in the first iteration and $10^{-6}$ times in later
ones; without such a pivot the method above takes over.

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

No step-size control or continuation is applied (section 6b describes the
separate continuation power flow).

## 6. Post-processing (generator dispatch)

Following MATPOWER `pfsoln`:

- At a slack bus the total generator active power is the computed injection
  plus local load; the first in-service generator at the bus takes the
  difference to the others' scheduled output.
- At PV and slack buses the total generator reactive power is the computed
  reactive injection plus local reactive load. Several generators at one bus
  share it in proportion to their reactive ranges. An infinite limit counts as
  $\pm M$, with $M$ the magnitude of the total plus those of all finite limits at
  the bus: generators without limits share equally, and one with limits stays
  within them as long as another has none. If no generator has a range, each is
  equally far from its limit.
- Generators outside their reactive limits by more than $10^{-6}$ pu produce a
  `reactive_limit_violation` notice. By default **limits are not enforced**;
  see section 6a.

The per-generator split is a convention; bus totals are what the network
equations determine, and they are what the validation compares.

### Branch loading

With the flows $S_f$ and $S_t$ at the two ends of a branch in MVA and its rating
$S_\text{rate}$ (`rate_a_mva`), the loading in percent is

$$
100\,\frac{\max(|S_f|, |S_t|)}{S_\text{rate}} \quad\text{(by power, the default)}, \qquad
100\,\frac{\max(|S_f|/|V_f|,\ |S_t|/|V_t|)}{S_\text{rate}} \quad\text{(by current)},
$$

with the voltages in per unit. By current, the rating stands for the current
$I_\text{rate} = S_\text{rate}/(\sqrt{3}\,V_\text{base})$ at each end, which is a thermal limit in
kA: the loading is $100\,I/I_\text{rate}$. The two agree at 1 pu; at 0.95 pu a line at 98 % of its
rating by power carries 103 % of its current. pandapower uses the current of lines with
$I_\text{rate}$ = `max_i_ka · df · parallel`, and OpenFlux's import of its nets sets
$S_\text{rate}$ to match. Results and the `openflux.screening-request` name the choice `loading`.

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
well-defined for several.

This order never lets go of a generator, so it can end in `ReactiveLimitsInfeasible` or without
convergence although a solution within the limits exists. A common case: the slack bus produces
too little next to generators that produce too much, is held at its lower limit in the same pass, and
has to supply more once the others are held. If the steps above fail, and only then, a second way
is tried, from the solution of step 1:

1. The slack buses keep their role: angle, set point and active balance.
2. A PV bus whose generators together exceed their limits is held at that limit and becomes PQ.
3. A held bus becomes PV again if its voltage is above the set point at the upper limit, or
   below it at the lower limit, by more than $10^{-7}$ pu: the limit is then no reason to be there.
4. Solve again, warm-started, and repeat. All buses change at once; if that returns to
   a combination seen before, one bus at a time, first the largest violation.

The result counts if nothing changes any more and the slack buses are within their limits
too. It has the notice `reactive_limits_released`. Solutions that the first way finds are not
affected: they are those of MATPOWER.

So a solution of the first way can hold a generator on the wrong side: below its set point with room to
produce more, or above it with room to produce less (by more than $10^{-5}$ pu, both in voltage and in
reactive power). Its regulator would leave the limit there, and the solution without that hold can be far
away. The numbers stay those of MATPOWER, and the notice `held_on_wrong_side` names the buses, the largest
deviation first.

If nothing changes any more and only a slack bus is outside its limits, that bus is held as well. A slack
bus has two roles: it fixes the angle, and it covers the balance of active power. Neither needs a
fixed voltage magnitude. A held slack bus keeps both, and gives up the third thing that it did as a
generator bus, holding its voltage. In the equations its $|V|$ becomes an unknown and its reactive
balance an equation; $\theta$ stays known and $P$ unknown, so there is one equation for each unknown.
The search goes on from the state reached, with slack and PV buses under the same rules 2 and 3 and one
change at a time, releases first.

At least one bus of the island must go on holding its voltage. If the last one reaches a limit,
the bus that is held at the opposite limit with its voltage nearest to its set point is released in the
same step, and without such a bus the search ends. With all generators at a limit the equations often have a
solution as well, but no voltage is controlled any more. In the 14-bus case such solutions have
voltages of 1.8 pu, or lie where more reactive power lowers the voltage. MATPOWER reports that
situation as infeasible too.

A solution with a held slack bus has the notice `slack_at_reactive_limit`, with the voltage of that bus and the
number of buses that still control theirs. `buses[].kind` remains `slack`. If the search ends without
a result, the error of the first way is reported, together with the fact that the power flow converges
without the limits (`NoneWithinReactiveLimits`).

Other programs differ here. MATPOWER makes the slack bus PQ and another bus the slack, which then covers the
losses (the first way above). pandapower 3.5.6 never holds the generators at a slack bus
to their limits (`_run_ac_pf_with_qlims_enforced` leaves out `ref_gens`).

Checked against all combinations of generators within or at a limit, solved with a separate dense
Newton solver from three starts: 696 situations of the 3-, 5-, 14- and 30-bus PGLib cases with other loads and
outages, and of 120 random synthetic networks with 5 to 14 buses. In 388 there was a result before, and it
is the same to the last bit. Of the 132 others with a solution in which some bus holds its voltage, 130 are found; each
keeps the equations within 1e-8 pu and the limits and voltage conditions within 1e-7 pu, and at each the
eigenvalues of the reduced Jacobian $dQ/d|V|$ have positive real parts. With all generators at a limit
that was not so in the 14-bus case. In the two that are missed Newton's method leads elsewhere from the state reached.

Validation: the `ac-qlim` checks compare with
references from MATPOWER's loop around PYPOWER's Newton solver (see
`validation/README.md`).

## 6b. Continuation power flow (maximum loading)

`solve_cpf` (`crates/openflux-solver/src/cpf.rs`), `openflux cpf` and the
continuation request (`spec/formats.md`) answer: how far can the loading grow
before the power flow has no solution? The specified injections grow linearly
with a loading parameter $\lambda$,

$$S^\text{spec}(\lambda) = S_\text{base} + \lambda S_x,$$

in one of two directions:

| `direction` | What is multiplied by $1 + \lambda$ |
|---|---|
| `load_and_generation` (default) | P and Q of every in-service load, P of every in-service generator; the slack covers the change in losses |
| `load_only` | P and Q of every in-service load; the slack covers the whole increase |

The solutions form a curve $F(x, \lambda) = 0$. Its point of largest
$\lambda$, the *nose*, is a saddle-node bifurcation: $J$ is singular there and
$\lambda_\max$ is the maximum loading along the direction.

**Method.** Predictor-corrector continuation with pseudo-arc-length
parameterisation [5], as MATPOWER `runcpf` with parameterisation 3:

1. The unit tangent $t$ spans the null space of $[J\;\; -s_x]$, where $s_x$
   holds the parts of $S_x$ that belong to the kept equations, and points
   towards the previous tangent (at the base case, towards growing $\lambda$).
2. Predict $y + \sigma t$ with $y = (x, \lambda)$, then correct with Newton on
   $F(y) = 0$ and $t^\top (y - y_\text{prev}) = \sigma$ until both residuals are
   below the tolerance.
3. Adapt $\sigma$ to a predictor error of $10^{-3}$, between $10^{-6}$ and 0.5;
   halve it when the corrector fails.
4. When $d\lambda/ds$ (the last component of $t$) changes sign, find its zero on
   that step by regula falsi until $|d\lambda/ds| < 10^{-10}$. $\lambda$ is
   stationary there, so an error $\delta$ in the location changes
   $\lambda_\max$ only by $O(\delta^2)$.

The arc-length condition is a dense matrix row, which would make the sparse LU
fill in completely. OpenFlux factors the system with the sparse row
$e_k^\top$ instead, $k$ being the unknown that dominates the tangent, and
obtains the arc-length step from two solves with that factorization (module
documentation of `cpf.rs`).

**Critical bus.** At the nose $t$ is the right null vector of $J$. Its voltage
part, scaled so that its largest entry in magnitude is $-1$, is reported as
`nose_dvm`; the bus with the smallest value, where the voltage falls fastest,
is the critical bus.

**Limits of the result.** Generator reactive limits are not enforced along the
curve, so $\lambda_\max$ assumes unlimited reactive support at PV buses and is
usually optimistic; branch ratings and voltage limits play no part. The curve
ends at the nose; the lower branch is not traced. Failures are reported with
the status of the base case, or `continuation_failed` (no load to scale,
corrector failure at the smallest step, no nose within 1000 steps).

Validation: the `cpf` and `cpf-load` checks compare $\lambda_\max$, the state at
the nose and `nose_dvm` with a point-of-collapse solution [6] built on
PYPOWER, a different method (see `validation/README.md`).

## 6c. Balancing generation (distributed slack)

A power flow takes the active set points as given, except at the slack bus, which
supplies the losses and any difference between set points and load. Benchmarks
for optimal power flow store placeholder set points, and with those the
difference can be so large that the power flow cannot be solved. `openflux balance`
(`crates/openflux-solver/src/balance.rs`) shares it over the generators of each
island in proportion to the room each has within its limits:

$$P_g = P_g^0 + D\,\frac{h_g}{\sum_k h_k}, \qquad h_g = \begin{cases} P_g^{\max} - P_g^0 & D > 0 \\ P_g^0 - P_g^{\min} & D < 0 \end{cases}$$

`D` starts as load minus set points. A surplus below 10 % counts as losses at
first, so that a balanced network keeps its set points. After each AC power flow
`D` grows by the difference between the output of the slack bus and its set
point, until that is below 1e-6 pu. The error shrinks by the marginal losses in
each pass.

No generator is moved outside its limits. Generators without a limit in the
direction of `D` stay where they are while the others have room, and share the
rest equally. If the limits leave no balanced dispatch, the result is an error.
Costs play no part: this is not an economic dispatch.

Of the 23 PGLib cases in the corpus, neither OpenFlux nor PYPOWER solves seven
with the set points in the file. Once balanced, OpenFlux solves all 23, and
PYPOWER solves those seven to the same voltages within 1e-13 pu.

## 6d. Connection capacity

How much generation or load can be connected at a bus? `openflux capacity`
(`crates/openflux-io/src/capacity.rs`) adds a power `P`, with `Q` in a fixed proportion
to it, at one bus at a time, and looks for the largest `P` with which the AC power flow

- has a solution,
- overloads no branch that is not overloaded without the addition, and adds at most 5
  percentage points to the loading of one that is,
- takes no voltage out of its range that is inside it without the addition, and moves none that is outside
  more than 0.005 pu further away, and
- leaves the generators of every island together within their active limits, as far as they
  are without it.

`P` starts at 1/128 of the largest power considered and doubles until one of these fails. The
last step is then halved until its ends differ by less than 0.1 % (or 1e-5 of the largest power
considered). The lower end is the answer, so it is always a power that was solved and keeps the
limits. The voltage of generator buses is held as in any power flow; reactive limits count only
if they are enforced (section 6a).

With outages, the same conditions must hold after each of them, compared with that outage without
the addition. The answer is the smallest over all of them. An outage that separates the bus from its
slack bus sets no limit, nor does one without a solution as the network is.

The search assumes that a power above a violating one violates a limit too. That is not a theorem: a plant
can relieve a line at first and overload it later, and in a loop the opposite can happen over a
small range. With outages, an answer is tried in all of them, and again whenever one of them lowers it, so the
power reported was solved in each. Close to voltage collapse the equations can have more than one solution. The
search starts from the solution without the addition, and may stop where it meets another one. The
buses are also independent questions: the capacities of two buses cannot be added.

With many scenarios, such as the hours of a year, the capacity is found in each on its own, exactly as for a
network with those loads and generation. The smallest one is that of a connection that may be used in every hour.

The answers for the 14-, 24- and 30-bus PGLib cases, for generation and load, with and without outages, were
compared with 190,095 power flows of PYPOWER. None of the 340 answers violates a limit there, nor does any of 24
smaller powers per answer. With 0.11 % more power the named limit is violated, with one exception: a plant at bus 6
of the 24-bus case after the outage of 6-10, which leaves that bus at 0.62 pu. There OpenFlux meets a second solution at about
268 MW, as PYPOWER does from the same starting point; from another one the capacity is higher.

In 120 power flows of pandapower for its Oberrhein network, with the iron losses of the transformers set to
zero, the answers and their limits hold too. OpenFlux puts those losses at the bus instead of in the loading of the
transformer; with them, capacities that a transformer limits came out up to 0.4 % higher than in pandapower.

## 6e. Diagnosis of a power flow without a solution

`openflux diagnose` (`crates/openflux-solver/src/diagnose.rs`) solves the AC power flow
and, if that fails, looks for the reason. Every finding rests on a calculation, and one
without a result is not reported. A finding is *shown* if the calculation establishes
it, and *suspected* if data stand out and the power flow converges once they are replaced:
that shows that they matter, not that they are wrong. The tool `diagnose_power_flow` of
`openflux mcp` and `POST /v0/diagnosis` of `openflux-server` give the same findings.

| Order | Test | Code |
|---|---|---|
| 1 | Validation has errors. For an island without a generator that holds a voltage: its load, and the branches out of service that lead to it | `no_supply`, or the code of the validation |
| 2 | With the reactive limits not enforced it converges | `reactive_limits` |
| 3 | It converges within 50 iterations; from the other start (flat, or the voltages in the network); from 1 pu with the angles of the DC power flow. Of several solutions the one with the highest lowest voltage | `iterations`, `start` |
| 4 | It converges with 1e-5 pu in place of the impedances below that | `near_zero_impedance` |
| 5 | Load and generation are halved, up to 20 times, until there is a solution, which a continuation (section 6b) follows upwards. If it reaches the given load, there is a solution after all | `start`; `too_much_load` with the end of the curve; `converges_at_lower_load` if the continuation fails; `not_the_load` if a millionth has no solution either |
| 6 | Set points and load differ by more than a tenth of the load, and it converges with the difference shared (section 6c). Then the network can carry the load, and tests 5 and 7 are reported only as far as they are about single powers | `generation_far_from_load`; `load_above_capacity` if the limits leave no such dispatch |
| 7 | Data that stand out are replaced, each kind by itself, and if that is not enough all together, without those that prove unnecessary | see below |

Tests 2 to 5 end the search when they find a solution. The end of the curve in test 5 is
the largest loading *along that path*, with load and generation in fixed proportions.

| Code | What stands out | Replaced by |
|---|---|---|
| `large_load`, `large_generation`, `large_impedance` | Values at least ten times the next largest one (at most half of all) | a thousandth |
| `all_impedances` | A quarter of the lines have the reactance of more than 1000 km of overhead line, at 0.4 ohm/km | impedances read as ohm; a hundredth; a thousandth of impedance and capacitance of the lines |
| `negative_reactance` | $x < 0$ | $\lvert x \rvert$ |
| `line_charging` | More than 3 times the load | a thousandth |
| `large_shunt` | More than all loads together | a thousandth |
| `voltage_set_point` | Outside 0.85 to 1.15 pu | 1 pu |
| `tap_ratio` | Outside 0.8 to 1.25 | 1 |
| `phase_shift` | More than 1 degree | 0 |

**Limits of the result.** A power flow that converges is not examined, though its data can
be wrong too. A wrong value that does not stand out is not found. The test of all
impedances needs real base voltages; files that say 1 kV everywhere give it nothing.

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

## 7a. Distribution factors (PTDF, LODF)

The DC flow $P_{f,k} = b_k(\theta_f - \theta_t - \varphi_k)$ is linear in the
injections, so its sensitivities do not depend on the operating point. With $B$ the
reduced matrix of section 7, $e_f$ and $e_t$ the unit vectors of the end buses of
branch $k$ (zero for a slack bus):

$$\text{PTDF}_{k,:} = b_k\,(e_f - e_t)^T B^{-1}$$

is the change of the flow on $k$ per MW that enters at a bus and leaves at the slack bus
of its island. $B$ is symmetric, so one sparse solve gives a row. With slack weights
$w$, $\sum_i w_i = 1$, the factors are $\text{PTDF} - (\text{PTDF}\,w)\mathbf{1}^T$.

An outage of branch $o$ between buses $f_o$ and $t_o$ has the effect of a transfer
between them that cancels the flow on $o$:

$$T_{k,o} = \text{PTDF}_{k,f_o} - \text{PTDF}_{k,t_o}, \qquad
\text{LODF}_{k,o} = \frac{T_{k,o}}{1 - T_{o,o}}, \qquad \text{LODF}_{o,o} = -1$$

If the outage cuts buses off from every slack bus, $T_{o,o} = 1$ and the factor does not
exist. These branches (the bridges of the network, with all slack buses as one node) are
found by a depth-first search and get NaN, also when the part that is cut off has a
generator and could run as an island. Implementation: `openflux_solver::sensitivity`;
Python: `openflux.matrices`.

**At an AC solution.** With $x$ the angles and voltages that are free, $J$ the Jacobian of section 5 and
$h(x)$ a flow, a loading or the losses, the change per unit of power that enters is

$$\frac{\partial h}{\partial (P, Q)} = \frac{\partial h}{\partial x}\,J^{-1}$$

For the power at an end of a branch, $S_f = V_f (y_{ff} V_f + y_{ft} V_t)^* = b + a$ with
$a = V_f (y_{ft} V_t)^*$ and $b = |V_f|^2 y_{ff}^*$:

$$\frac{\partial S_f}{\partial \theta_f} = -\frac{\partial S_f}{\partial \theta_t} = j a, \qquad
\frac{\partial S_f}{\partial |V_f|} = \frac{a + 2 b}{|V_f|}, \qquad
\frac{\partial S_f}{\partial |V_t|} = \frac{a}{|V_t|}$$

A loading follows the end with the higher value, so it has a kink where both ends are equal. The losses are the
sum of $\operatorname{Re}(S_f + S_t)$ over all branches. The tests compare all of them with central differences of
the power flow itself, in OpenFlux and in pandapower. Implementation: `flow_sensitivities` in `openflux.matrices`.

## 8. Assumptions and limitations

- Loads have a constant power, or parts with constant current and constant impedance (the
  `const_*_percent` fields in `spec/formats.md`); no other dependence on the voltage and none on the frequency.
- Reactive limits are reported, and enforced only on request (section 6a). As in MATPOWER,
  held generators are released again only if no solution is found otherwise.
- Single or multiple fixed slack buses. A distributed slack is a separate step
  that changes the set points (section 6c), not part of the power flow.
- No automatic tap-changer, phase-shifter or remote voltage control in a power flow. The Python
  package moves the tap changers of pandapower nets between power flows.
- No HVDC or FACTS models (a two-terminal DC line of a PSS/E file is imported as
  fixed loads); balanced positive-sequence model only.
- Newton's method converges locally; heavily loaded cases or poor initial
  points may fail. Seven PGLib-OPF cases do not converge from case data in
  either OpenFlux or PYPOWER; they do with balanced generation (section 6c).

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
5. V. Ajjarapu and C. Christy, "The continuation power flow: a tool for
   steady state voltage stability analysis," *IEEE Transactions on Power
   Systems*, vol. 7, no. 1, pp. 416–423, 1992.
6. C. A. Cañizares and F. L. Alvarado, "Point of collapse and continuation
   methods for large AC/DC systems," *IEEE Transactions on Power Systems*,
   vol. 8, no. 1, pp. 1–8, 1993.
