# The power-flow problem

Power flow (or load flow) is the central calculation of power-system
analysis. Given the loads and the generator set points, it finds the voltage
magnitude and angle at every bus. Everything else follows from those
voltages: the flow and losses of every line and transformer, the reactive
power each generator must supply, and whether any limit is violated.
Planning studies, contingency analysis and operational security checks are
all, at heart, many power flows.

## Bus types

Each bus has four quantities: the voltage magnitude $|V|$ and angle $\theta$,
and the net injected active and reactive power $P$ and $Q$. The network
equations fix two of them; the other two must be specified. Which two depends
on what is connected:

| Bus type | Typical equipment | Specified | Unknown |
|:--|:--|:--|:--|
| PQ | loads, buses without generation | $P$, $Q$ | $\lvert V\rvert$, $\theta$ |
| PV | generators with voltage control | $P$, $\lvert V\rvert$ | $Q$, $\theta$ |
| Slack | one large generator or the grid connection | $\lvert V\rvert$, $\theta$ | $P$, $Q$ |

The slack bus exists for two reasons. Angles are only defined relative to a
reference, and its angle (usually $0$) provides one. And the losses are not
known before the solution, so one generator must be free to supply whatever
active power is left over; the slack bus takes up that balance.

## The power balance equations

With the bus admittance matrix $Y = G + jB$ of
[chapter 3](/learn/power-flow-fundamentals/network-model), the complex power
injected at bus $i$ is

$$
S_i = V_i I_i^* = V_i \sum_k Y_{ik}^* V_k^*.
$$

Written in polar coordinates, with $\theta_{ik} = \theta_i - \theta_k$, the
real and imaginary parts are

$$
P_i = |V_i| \sum_k |V_k| \left(G_{ik}\cos\theta_{ik} + B_{ik}\sin\theta_{ik}\right),
$$

$$
Q_i = |V_i| \sum_k |V_k| \left(G_{ik}\sin\theta_{ik} - B_{ik}\cos\theta_{ik}\right).
$$

The power-flow problem is to find the unknown angles and magnitudes for which
these computed injections equal the specified ones. There is one $P$
equation for every PV and PQ bus, and one $Q$ equation for every PQ bus,
exactly as many as there are unknowns.

::::example[Counting the unknowns of the IEEE 14-bus network]
The IEEE 14-bus network has one slack bus, four PV buses and nine PQ buses.
How many equations does its power flow have?

:::solution
The unknowns are the angles of the $4 + 9 = 13$ non-slack buses and the
voltage magnitudes of the 9 PQ buses: 22 unknowns, matched by 13 active-power
and 9 reactive-power equations.
:::
::::

The equations are nonlinear: products of voltage magnitudes, and sines and
cosines of angles. They have no closed-form solution and are solved
iteratively.

## Newton-Raphson

Collect the unknowns in a vector $x$ and the differences between computed and
specified injections, the *mismatches*, in $F(x)$. A solution is a point where
$F(x) = 0$. Newton's method linearises $F$ around the current estimate and
solves the linear system for a correction:

$$
J(x_k)\,\Delta x = -F(x_k), \qquad x_{k+1} = x_k + \Delta x,
$$

where the Jacobian $J = \partial F / \partial x$ holds the sensitivities of
the injections to the angles and magnitudes. $J$ has the same sparsity as $Y$,
so each step costs one sparse LU factorisation. The iteration stops when the
largest mismatch is below a tolerance, by default $10^{-8}$ pu in OpenFlux,
which is 1 W on a 100 MVA base.

Close to the solution the error roughly squares at every iteration: an error
of $10^{-3}$ becomes about $10^{-6}$, then $10^{-12}$. This *quadratic
convergence* is why Newton-Raphson, introduced for power flow by Tinney and
Hart in 1967, is still the standard method.

The figure below solves the three-bus network of chapter 3 with the OpenFlux
engine, compiled to WebAssembly and running in your browser. Change the
generator set point or a load and the engine solves again. Switch to a flat
start (all voltages 1 pu, all angles 0) and watch the mismatch fall by orders
of magnitude per iteration.

::interactive[The three-bus network solved by the OpenFlux engine. All values are the engine's results for the inputs you set.]{component="power-flow" case="of_3bus_xfmr" show="results,convergence"}

Increase the load at bus 3 step by step. The voltage at bus 3 falls, the
losses grow faster than the load, and the solver needs more iterations. At
some point no solution exists at all: the network cannot transport that much
power at any voltage. This is the *maximum loadability* of the network, the
tip of the nose curve of
[chapter 5](/learn/power-flow-fundamentals/security). Near it, the
Jacobian becomes singular and Newton's method fails.

The same experiment on a larger network: open the IEEE 14-bus network in the
grid workbench and raise the load with its slider.

::tool[Open the IEEE 14-bus network in the grid workbench]{href="/engineer/grid?case=pglib_case14_ieee&lesson=power-flow-fundamentals/power-flow"}

:::warning[What this model leaves out]
The power flow above assumes constant-power loads, a balanced network and
fixed transformer taps. By default OpenFlux reports generators that exceed their
reactive power limits. With "Q limits" in the workbench it switches their buses
from PV to PQ, as commercial tools do. The [engine specification](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/power-flow.md#8-assumptions-and-limitations)
lists every assumption.
:::

## The DC approximation

For a transmission network, three observations simplify the equations
drastically:

- resistance is much smaller than reactance ($r \ll x$), so $G_{ik} \approx 0$;
- voltage magnitudes stay near 1 pu;
- angle differences across a branch are small, so
  $\sin\theta_{ik} \approx \theta_{ik}$.

Then the active-power flow over a branch reduces to

$$
P_{ik} = \frac{\theta_i - \theta_k}{x_{ik}},
$$

and the bus injections become linear in the angles: $P = B'\theta$, with
$B'$ built like $Y$ from the reactances $1/x$ alone. This *DC power flow* (no
direct current involved; the name refers to its resemblance to a resistive DC
circuit) solves in one linear step and always has a solution. It ignores
reactive power, voltage magnitudes and losses. It is the model behind most
market coupling and contingency screening, where speed matters more than
voltage detail. The grid workbench solves both: switch its method between AC
and DC to compare.

::::example[DC power flow on the three-bus network]
Use the DC approximation on the three-bus network, ignoring the transformer's
tap and phase shift and the shunt at bus 3. The reactances are
$x_{12} = 0.06$, $x_{23} = 0.12$ and $x_{13} = 0.08$ pu. Bus 2 injects
$60 - 20 = 40$ MW, bus 3 draws 120 MW, and bus 1 is the slack with
$\theta_1 = 0$.

:::solution
The branch susceptances are $1/0.06 = 16.67$, $1/0.12 = 8.33$ and
$1/0.08 = 12.5$ pu. Without the slack row and column, on a 100 MVA base,

$$
\begin{bmatrix} 25 & -8.33 \\ -8.33 & 20.83 \end{bmatrix}
\begin{bmatrix} \theta_2 \\ \theta_3 \end{bmatrix}
=
\begin{bmatrix} 0.4 \\ -1.2 \end{bmatrix}
\quad\Rightarrow\quad
\theta_2 = -0.003692,\ \theta_3 = -0.05908\ \text{rad}.
$$

The flows are $P_{12} = 0.003692 \cdot 16.67 = 0.0615$ pu (6.2 MW),
$P_{13} = 0.05908 \cdot 12.5 = 0.7385$ pu (73.8 MW) and
$P_{23} = (0.05908 - 0.003692)\cdot 8.33 = 0.4615$ pu (46.2 MW). The slack supplies
$6.2 + 73.8 = 80$ MW, exactly the net load: a DC power flow has no losses.
With its original inputs, the AC solution in the figure above has the slack
supplying about 83 MW; the
difference is the losses and the shunt conductance at bus 3.
:::
::::

## Self-test

::::quiz
Which quantities are specified at a PV bus?

- [ ] $P$ and $Q$
- [x] $P$ and $|V|$
- [ ] $|V|$ and $\theta$

:::answer
Active power and voltage magnitude: a generator controls its output with the
turbine and its terminal voltage with the excitation. Its reactive power and
its angle follow from the solution.
:::
::::

::::quiz
A network has one slack bus, 10 PV buses and 50 PQ buses. How many unknowns
does its AC power flow have?

- [ ] 61
- [x] 110
- [ ] 122

:::answer
60 angles (all buses except the slack) plus 50 voltage magnitudes (the PQ
buses): 110 unknowns and 110 equations.
:::
::::

::::quiz
Which generator supplies the network losses in a power-flow solution?

- [ ] All generators, in proportion to their output
- [x] The slack bus
- [ ] None: losses are neglected

:::answer
The slack bus. Its active power is left free precisely because the losses
are only known once the voltages are. Some tools distribute the slack over
several generators. In OpenFlux that is a separate step, "Balance generation",
which gives every generator a new set point.
:::
::::

::::quiz
Name the three assumptions behind the DC power flow, and one situation in
which it gives misleading results.

:::answer
Resistance much smaller than reactance, voltage magnitudes close to 1 pu, and
small angle differences. It misleads wherever these fail or wherever
reactive power matters: distribution networks with high $r/x$ ratios,
heavily loaded systems with low voltages, and any question about voltage
limits or reactive power, which the DC model does not represent.
:::
::::

::::quiz
Why can Newton's method fail to converge even when the network is fine?

:::answer
Newton's method converges only from a starting point close enough to the
solution. A poor initial guess, for example a flat start on a heavily loaded
network with large angle differences, can send it to a region where the
linearisation is poor. A better start, such as a previous solution, usually
helps. When the load exceeds the network's maximum loadability, however, no
solution exists and no starting point helps.
:::
::::
