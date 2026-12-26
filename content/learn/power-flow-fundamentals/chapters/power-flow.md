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
active power is left over; the slack bus takes up that balance. How much its place matters, and how to share
the balance over several generators, is measured in
[Slack bus and distributed slack](/learn/guides/distributed-slack-python).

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
the injections to the angles and magnitudes. The iteration stops when the
largest mismatch is below a tolerance, by default $10^{-8}$ pu in OpenFlux,
which is 1 W on a 100 MVA base.

### The elements of the Jacobian

Order the unknowns as angles first, then magnitudes, and the equations as $P$
first, then $Q$. The Jacobian then has four blocks:

$$
\begin{bmatrix}
\dfrac{\partial P}{\partial \theta} & \dfrac{\partial P}{\partial |V|} \\[3.5ex]
\dfrac{\partial Q}{\partial \theta} & \dfrac{\partial Q}{\partial |V|}
\end{bmatrix}
\begin{bmatrix} \Delta\theta \\[1ex] \Delta |V| \end{bmatrix}
= -\begin{bmatrix} P - P^\text{spec} \\[1ex] Q - Q^\text{spec} \end{bmatrix}.
$$

There is a $P$ row and a $\theta$ column for every PV and PQ bus, and a $Q$ row
and a $|V|$ column for every PQ bus only. Differentiating the power balance
equations gives the elements. Here $P_i$ and $Q_i$ are the *computed*
injections at the current estimate, not the specified ones.

| Element | Off-diagonal, $k \ne i$ | Diagonal, $k = i$ |
|:--|:--|:--|
| $\partial P_i/\partial\theta_k$ | $\lvert V_i\rvert\lvert V_k\rvert(G_{ik}\sin\theta_{ik} - B_{ik}\cos\theta_{ik})$ | $-Q_i - B_{ii}\lvert V_i\rvert^2$ |
| $\partial P_i/\partial\lvert V_k\rvert$ | $\lvert V_i\rvert(G_{ik}\cos\theta_{ik} + B_{ik}\sin\theta_{ik})$ | $P_i/\lvert V_i\rvert + G_{ii}\lvert V_i\rvert$ |
| $\partial Q_i/\partial\theta_k$ | $-\lvert V_i\rvert\lvert V_k\rvert(G_{ik}\cos\theta_{ik} + B_{ik}\sin\theta_{ik})$ | $P_i - G_{ii}\lvert V_i\rvert^2$ |
| $\partial Q_i/\partial\lvert V_k\rvert$ | $\lvert V_i\rvert(G_{ik}\sin\theta_{ik} - B_{ik}\cos\theta_{ik})$ | $Q_i/\lvert V_i\rvert - B_{ii}\lvert V_i\rvert$ |

What the blocks say, for a transmission network, where $G$ is small compared
with $B$ and the angle differences are small:

- $\partial P/\partial\theta$ is large: a bus sends out more active power when its
  angle moves ahead of its neighbours'.
- $\partial P/\partial|V|$ is small: voltage magnitudes have little effect on
  active power.
- $\partial Q/\partial\theta$ is small: angles have little effect on reactive
  power.
- $\partial Q/\partial|V|$ is large: a bus sends out more reactive power when its
  voltage rises above its neighbours'.

An off-diagonal element is zero if buses $i$ and $k$ are not connected, so $J$ is
as sparse as $Y$ and each step costs one sparse LU factorisation.

:::note[Other notations]
Many books define the mismatch as specified minus computed,
$\Delta P = P^\text{spec} - P$, and write $J\,\Delta x = [\Delta P;\ \Delta Q]$.
The minus sign has moved, the step is the same. Some use
$\Delta|V|/|V|$ as the unknown, which multiplies every $|V|$ column by its
$|V_k|$.
:::

::::example[One Newton-Raphson iteration by hand]
Take the three-bus network of chapter 3, now with its tap, phase shift and
shunt. Rows 2 and 3 of its admittance matrix are, in pu,

$$
\begin{aligned}
Y_{21} &= -5 + j15, & Y_{31} &= -1.2370 + j12.6700, \\
Y_{22} &= 6.9608 - j22.7931, & Y_{32} &= -1.9608 + j7.8431, \\
Y_{23} &= -1.9608 + j7.8431, & Y_{33} &= 2.7590 - j20.1745.
\end{aligned}
$$

Bus 1 is the slack with $|V_1| = 1.02$ and $\theta_1 = 0$. Bus 2 is a PV bus with
$|V_2| = 1.01$ that generates 60 MW and has a load of 20 MW. Bus 3 is a PQ bus
with a load of 120 MW and 40 Mvar. The base is 100 MVA. Do one iteration from a
*flat start*: unknown angles 0 and unknown magnitudes 1 pu. Work with four
decimals; two are enough in the Jacobian.

:::solution
**Unknowns and specified values.** The unknowns are $\theta_2$, $\theta_3$ and
$|V_3|$. The equations are those for $P_2$, $P_3$ and $Q_3$, with
$P_2^\text{spec} = 0.6 - 0.2 = 0.4$, $P_3^\text{spec} = -1.2$ and
$Q_3^\text{spec} = -0.4$ pu.

**Computed injections.** At the flat start $\theta_2 = \theta_3 = 0$ and
$|V_3| = 1$. All cosines are 1 and all sines 0, so
$P_i = |V_i|\sum_k |V_k| G_{ik}$ and $Q_i = -|V_i|\sum_k |V_k| B_{ik}$:

$$
\begin{aligned}
P_2 &= 1.01\,(-1.02 \cdot 5 + 1.01 \cdot 6.9608 - 1.9608) = -0.0307, \\
P_3 &= -1.02 \cdot 1.2370 - 1.01 \cdot 1.9608 + 2.7590 = -0.4831, \\
Q_2 &= -1.01\,(1.02 \cdot 15 - 1.01 \cdot 22.7931 + 7.8431) = -0.1233, \\
Q_3 &= -(1.02 \cdot 12.6700 + 1.01 \cdot 7.8431 - 20.1745) = -0.6704.
\end{aligned}
$$

$Q_2$ has no equation, because bus 2 is a PV bus, but the diagonal element
$\partial P_2/\partial\theta_2$ needs it.

**Mismatches**, computed minus specified:

$$
F = \begin{bmatrix} -0.0307 - 0.4 \\ -0.4831 + 1.2 \\ -0.6704 + 0.4 \end{bmatrix}
= \begin{bmatrix} -0.4307 \\ 0.7169 \\ -0.2704 \end{bmatrix}.
$$

**Jacobian.** With the formulas of the table (the elements
$\partial P_2/\partial\theta_3$ and $\partial P_3/\partial\theta_2$ are equal here only
because all angles are 0):

$$
\begin{aligned}
\partial P_2/\partial\theta_2 &= 0.1233 + 22.7931 \cdot 1.01^2 = 23.37, \\
\partial P_2/\partial\theta_3 &= \partial P_3/\partial\theta_2 = -1.01 \cdot 7.8431 = -7.92, \\
\partial P_3/\partial\theta_3 &= 0.6704 + 20.1745 = 20.84, \\
\partial P_2/\partial|V_3| &= 1.01 \cdot (-1.9608) = -1.98, \\
\partial P_3/\partial|V_3| &= -0.4831 + 2.7590 = 2.28, \\
\partial Q_3/\partial\theta_2 &= -1.01 \cdot (-1.9608) = 1.98, \\
\partial Q_3/\partial\theta_3 &= -0.4831 - 2.7590 = -3.24, \\
\partial Q_3/\partial|V_3| &= -0.6704 + 20.1745 = 19.50.
\end{aligned}
$$

**Step.** The system $J\,\Delta x = -F$ is

$$
\begin{bmatrix} 23.37 & -7.92 & -1.98 \\ -7.92 & 20.84 & 2.28 \\ 1.98 & -3.24 & 19.50 \end{bmatrix}
\begin{bmatrix} \Delta\theta_2 \\ \Delta\theta_3 \\ \Delta|V_3| \end{bmatrix}
= \begin{bmatrix} 0.4307 \\ -0.7169 \\ 0.2704 \end{bmatrix}.
$$

Eliminating $\Delta\theta_2$ from the last two rows leaves

$$
\begin{bmatrix} 18.16 & 1.61 \\ -2.57 & 19.67 \end{bmatrix}
\begin{bmatrix} \Delta\theta_3 \\ \Delta|V_3| \end{bmatrix}
= \begin{bmatrix} -0.5709 \\ 0.2339 \end{bmatrix},
$$

so $\Delta|V_3| = 0.0077$ pu, $\Delta\theta_3 = -0.0321$ rad and, from the first
row, $\Delta\theta_2 = 0.0082$ rad.

**Update.** The new estimate is $\theta_2 = 0.0082$ rad, $\theta_3 = -0.0321$ rad and
$|V_3| = 1 + 0.0077 = 1.0077$ pu. In degrees the angles are $0.47$ and $-1.84$.

**Check.** At these voltages the power balance gives $Q_3 = -0.3847$ pu, a
mismatch of $-0.3847 + 0.4 = 0.0153$ pu. The mismatches of $P_2$ and $P_3$ are
smaller still. One iteration has reduced the largest mismatch from 0.7169 to
0.0153 pu.
:::
::::

Further iterations repeat the same steps with a new Jacobian. Computed without
rounding, they give:

| Iteration | $\theta_2$ | $\theta_3$ | $\lvert V_3\rvert$ (pu) | Largest mismatch (pu) |
|:--|--:|--:|--:|--:|
| 0 | 0° | 0° | 1.0000 | $7.17 \cdot 10^{-1}$ |
| 1 | 0.469° | -1.840° | 1.0077 | $1.53 \cdot 10^{-2}$ |
| 2 | 0.459° | -1.833° | 1.0070 | $1.16 \cdot 10^{-5}$ |
| 3 | 0.459° | -1.833° | 1.0070 | $6.7 \cdot 10^{-12}$ |

Divide each mismatch by the square of the one before it and the result is 0.03,
0.05 and 0.05: it settles at a constant. Close to the solution the number of correct digits
therefore roughly doubles at every iteration. This *quadratic
convergence* is why Newton-Raphson, introduced for power flow by Tinney and
Hart in 1967, is still the standard method. With the voltages known, the
remaining injections follow from the power balance equations: the slack supplies
$P_1 = 82.9$ MW, and the generator at bus 2 delivers
$-29.3 + 10 = -19.3$ Mvar, given the 10 Mvar load there.

For another exercise of this kind, with the code of every step and the iterations of
Gauss-Seidel, see [A 3-bus load flow problem, solved step by step](/learn/guides/three-bus-load-flow).
[Load flow, step by step](/engineer/newton-raphson) does the same for an exercise of your own, also with the
fast decoupled and DC methods.

The figure below solves the same network with the OpenFlux engine, compiled to
WebAssembly and running in your browser. Switch to a flat start and it repeats
the table above. Then change the generator set point or a load, and the engine
solves again.

::interactive[The three-bus network solved by the OpenFlux engine. All values are the engine's results for the inputs you set.]{component="power-flow" case="of_3bus_xfmr" show="results,convergence"}

Increase the load at bus 3 in large steps, from 120 to 500, 800 and 900 MW. Its voltage
falls, the losses grow faster than the load, and the solver needs more iterations. Between 930
and 940 MW the solution disappears: the network cannot transport that much power at any
voltage. This is the *maximum loadability* of the network, the
tip of the nose curve of
[chapter 5](/learn/power-flow-fundamentals/security). Near it, the
Jacobian becomes singular and Newton's method fails.

On a larger network, open the IEEE 14-bus network in the grid workbench and raise the load with
its slider. At 160 %, the end of the slider, the lowest voltage has fallen from 0.963 to
0.923 pu, well out of its permitted range, but there still is a solution. How much further the
load can grow is the subject of chapter 5.

::tool[Open the IEEE 14-bus network in the grid workbench]{href="/engineer/grid?case=pglib_case14_ieee&lesson=power-flow-fundamentals/power-flow"}

:::warning[What this model leaves out]
The power flow above assumes constant-power loads, a balanced network and
fixed transformer taps. By default OpenFlux reports generators that exceed their
reactive power limits. With "Q limits" in the workbench it switches their buses
from PV to PQ, as commercial tools do. When to switch, and when to switch back, is in
[Generator reactive limits](/learn/guides/reactive-limits-python). The [engine specification](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/power-flow.md#8-assumptions-and-limitations)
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
circuit) solves in one linear step. It has a solution for any load, however large, as long as
every part of the network has a slack bus. It ignores
reactive power, voltage magnitudes and losses. It is the model behind most
market coupling and contingency screening, where speed matters more than
voltage detail. The grid workbench solves both: switch its method between AC
and DC to compare.

::::example[DC power flow on the three-bus network]
Use the DC approximation on the three-bus network, ignoring the transformer's
tap and phase shift and the shunt at bus 3. The reactances of chapter 3 are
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
buses): 110 unknowns and 110 equations. The Jacobian is $110 \times 110$, with
60 rows for $P$ and 50 for $Q$.
:::
::::

::::quiz
Bus 3 of the worked iteration gets a generator that holds $|V_3|$ constant. What
happens to the $3 \times 3$ Jacobian?

- [ ] It stays $3 \times 3$, with other numbers
- [ ] It becomes $4 \times 4$
- [x] It becomes $2 \times 2$

:::answer
Bus 3 changes from PQ to PV. $|V_3|$ is no longer unknown, so its column goes, and
$Q_3$ is no longer specified, so its row goes. The two $P$ rows and the two $\theta$
columns remain, and $Q_3$ is calculated after the solution.
:::
::::

::::quiz
The generator at bus 2 of the worked iteration reaches its upper reactive power
limit. Which rows and columns does the Jacobian have after that?

:::answer
The generator can no longer hold $|V_2|$, so bus 2 becomes a PQ bus.
$Q_2^\text{spec}$ is now the limit minus the reactive load at the bus, and $|V_2|$
is unknown. The Jacobian gains a row for $Q_2$ and a column for $|V_2|$ and
becomes $4 \times 4$: rows $P_2$, $P_3$, $Q_2$, $Q_3$ and columns $\theta_2$,
$\theta_3$, $|V_2|$, $|V_3|$. The old rows remain, each with one element more. If
$|V_2|$ later rises above its set point, the generator can hold the voltage again
and bus 2 returns to PV.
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
