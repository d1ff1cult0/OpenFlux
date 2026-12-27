# Security and voltage collapse

A power flow says whether the network is fine *now*. Operators and planners
need more: is it still fine after a line trips, and how much more load can it
carry? Both questions are answered with the power flow of
[chapter 4](/learn/power-flow-fundamentals/power-flow), solved many times.

## The N-1 criterion

A network with $N$ elements in service is *N-1 secure* if it stays within its
limits after the loss of any single one of them: no overloaded branch, no
voltage outside its range, no load cut off. Transmission systems are operated
this way because lines do trip, through lightning, faults or failures, and
nobody knows in advance which one.

When a branch goes out, its flow does not disappear. It moves to the parallel
paths, divided according to their impedances. The network has to have room for
it *before* the outage, which is why the lines of a secure network are rarely
loaded to their ratings.

::::example[An outage in the three-bus network]
The DC power flow of the three-bus network in chapter 4 gave
$P_{12} = 6.2$ MW, $P_{13} = 73.8$ MW and $P_{23} = 46.2$ MW. Branch 1-3 trips.
Branch 2-3 is rated 100 MVA. Is the network N-1 secure?

:::solution
Only the path 1-2-3 is left. Bus 3 draws 120 MW, all of it over branch 2-3:
$P_{23} = 120$ MW, 20% above the rating. Bus 2 injects 40 MW, so branch 1-2
carries the other $P_{12} = 80$ MW.

The 73.8 MW of branch 1-3 has moved to the only parallel path: $P_{12}$ and
$P_{23}$ both rose by exactly that amount. The network is not N-1 secure,
although no branch was overloaded before the outage.
:::
::::

An outage can also split the network. If the only branch to a bus trips, the
load behind it is cut off, whatever the ratings are.

### Screening

To check the criterion, take each line, transformer and generator out in turn and solve a power
flow: $N$ solutions for N-1, and $N(N-1)/2$ for every pair (N-2). The DC
approximation makes this very fast, but it sees no voltages and no reactive
power. OpenFlux solves the full AC equations for every outage.

The IEEE 14-bus network has 20 branches. In the case of the library, whose generators hold
1.00 pu and not the higher voltages of the textbook case, none is
loaded above 60.3% of its rating. Three outages still cause new violations, even if the
generators can supply any amount of reactive power:

| Outage | Highest loading | Lowest voltage |
|:--|--:|--:|
| Branch 1-2 | 233% on branch 1-5 | 0.923 pu at bus 5 |
| Branch 6-13 | 60% on branch 1-5 | 0.922 pu at bus 13 |
| Branch 9-14 | 61% on branch 1-5 | 0.921 pu at bus 14 |

The slack generator at bus 1 has two lines to the rest of the network. When
branch 1-2 trips, its 169 MW has to join the 77 MW on branch 1-5, which ends up
with 291 MW: more than the sum, because the losses rise too. The other two
outages overload nothing but let a voltage fall below its limit of 0.94 pu. A DC
power flow would have missed them.

Generators fail too. The lab can take them out in turn as well, and lets the others share what is
lost. Without the machine at bus 3, which produces no active power but 67 Mvar, the voltage there
falls to 0.926 pu. Without the generator at bus 1 the rest of the network cannot supply the load at
all.

::tool[Screen all 20 outages in the simulation lab]{href="/engineer/lab?case=pglib_case14_ieee&experiment=n-1&method=ac&run=1"}

::tool[See the network without branch 1-2]{href="/engineer/grid?case=pglib_case14_ieee&out=1&lesson=power-flow-fundamentals/security"}

### When generators reach their reactive limits

The table above is too optimistic. Before any outage, the generator at bus 2 already supplies
65 Mvar where its limit is 30, and the one at bus 3 supplies 67 Mvar where its limit is 40. With
the limits enforced, a generator that reaches one no longer holds its voltage: its bus becomes a
PQ bus ([chapter 4](/learn/power-flow-fundamentals/power-flow#bus-types)). The intact network still has a
solution then, but the screening changes completely. (The lab also holds the slack generator to its limits, 0 to
10 Mvar here.)

| Outcome of the 20 outages | Any reactive power | Limits enforced |
|:--|--:|--:|
| Secure | 17 | 9 |
| New violations | 3 | 8 |
| No solution found | 0 | 3 |

The three are the outages of branches 1-2, 1-5 and 2-3. "No solution found" is a reason to look closer, not yet a verdict:
always check which limits a study has enforced. If the slack generator may supply any amount, as a strong grid would, only
the outage of branch 1-2 is left without a solution. The generators then cannot hold up the voltages, and load would have to be shed. The guide
[Generator reactive limits](/learn/guides/reactive-limits-python) writes the loop that enforces them, and the
[synchronous generator calculator](/engineer/synchronous-generator) shows where such limits come from.

::tool[Screen the outages with the limits enforced]{href="/engineer/lab?case=pglib_case14_ieee&experiment=n-1&method=ac&qlimits=1&run=1"}

### Where the flow goes

In the DC approximation all flows are linear in the injections. The share of the
flow of branch $o$ that moves to branch $k$ when $o$ trips is therefore a fixed
number, the *line outage distribution factor* (LODF), whatever the load is:

$$
P_k^\text{after} = P_k + \text{LODF}_{k,o}\,P_o.
$$

In the three-bus network the flow of branch 1-3 has only one other path, so its
factors are $+1$ for branches 1-2 and 2-3. In a meshed network the flow divides. The
factors follow from a second table, the *power transfer distribution factors* (PTDF):
the change of every flow when 1 MW more enters at one bus and leaves at the slack bus.

::::example[Distribution factors of the three-bus network]
Find the PTDF of all three branches for bus 2 and bus 3, with bus 1 as the slack. Use them for the
flows of chapter 4, and derive the LODF of branch 1-2 for the outage of branch 1-3.

:::solution
Chapter 4 has the matrix of the DC power flow. With 1 pu entering at bus 2 and leaving at bus 1,

$$
\begin{bmatrix} 25 & -8.33 \\ -8.33 & 20.83 \end{bmatrix}
\begin{bmatrix} \theta_2 \\ \theta_3 \end{bmatrix}
= \begin{bmatrix} 1 \\ 0 \end{bmatrix}
\quad\Rightarrow\quad \theta_2 = 0.04615,\ \theta_3 = 0.01846.
$$

The flows are $P_{12} = (0 - 0.04615)/0.06 = -0.769$, $P_{13} = (0 - 0.01846)/0.08 = -0.231$ and
$P_{23} = (0.04615 - 0.01846)/0.12 = 0.231$. For bus 3, with the 1 in the second row,
$\theta_2 = 0.01846$ and $\theta_3 = 0.05538$:

| Branch | PTDF for bus 2 | PTDF for bus 3 |
|:--|--:|--:|
| 1-2 | -0.769 | -0.308 |
| 1-3 | -0.231 | -0.692 |
| 2-3 | 0.231 | -0.308 |

Bus 2 injects 40 MW and bus 3 draws 120 MW, so
$P_{12} = -0.769 \cdot 40 + 0.308 \cdot 120 = 6.2$ MW, as in chapter 4.

For the LODF, think of the outage of branch 1-3 as a transfer from bus 1 to bus 3 that cancels its
flow. Of each MW that enters at bus 1 and leaves at bus 3, 0.308 takes branch 1-2 and 0.692 branch 1-3
itself. The transfer has to push all power out of 1-3, so

$$
\text{LODF}_{12,13} = \frac{0.308}{1 - 0.692} = 1.
$$

All of the flow moves to branch 1-2, as there is no other path.
:::
::::

The factors are quick to use, and markets and operators work with them. They are also
an approximation. Take the outage of branch 1-2 in the IEEE 14-bus network, starting
from the flows of the AC solution. A negative flow runs from the second bus to the first:

| Branch | Before | LODF | Estimate | AC power flow |
|:--|--:|--:|--:|--:|
| 1-5 | 77.2 MW | 1.000 | 246.2 MW | 291.2 MW |
| 4-5 | -60.8 MW | -0.493 | -144.2 MW | -139.4 MW |
| 2-5 | 40.2 MW | -0.478 | -40.5 MW | -37.8 MW |
| 2-4 | 55.1 MW | -0.353 | -4.7 MW | -2.8 MW |

Most estimates are a few megawatts off. The one for branch 1-5 misses 45 MW: it is the
line from the slack bus, and the factors know nothing of the losses that the slack
bus has to supply. A common way of working is to let the factors point out the outages
that matter, and to solve the full equations for those. If the whole AC screening takes
less than a second, as it does here, the first step can be left out.

The [PTDF and LODF calculator](/engineer/ptdf-lodf) makes both tables from line data; this network is one of its
examples. In Python, `openflux.matrices.lodf(net)` and `ptdf(net)` give them for networks of any size.

:::note[What follows after an outage]
An overloaded line heats up over minutes, so there is some time to act: move
generation, switch lines, or shed load as a last resort. If nobody does, its
protection may trip it as well, its flow moves on to the next lines, and the
outage *cascades*. Many large blackouts developed this way.
:::

## How much power can a line carry?

The rating of a line is a thermal limit. There is a second limit that has
nothing to do with heat. Take the simplest case: a source with fixed voltage
$E$ feeds a load $P + jQ$ through a lossless reactance $x$. In per unit, with
the angle $\delta$ between the two voltages, the power that arrives is

$$
P = \frac{E V}{x}\sin\delta, \qquad Q = \frac{E V}{x}\cos\delta - \frac{V^2}{x}.
$$

Eliminating $\delta$ with $\sin^2\delta + \cos^2\delta = 1$ leaves a quadratic
equation in $V^2$:

$$
V^4 + \left(2Qx - E^2\right)V^2 + x^2\left(P^2 + Q^2\right) = 0,
$$

$$
V^2 = \frac{E^2}{2} - Qx \pm \sqrt{\frac{E^4}{4} - E^2 Q x - P^2x^2}.
$$

So one load has *two* possible voltages, a high and a low one. The high one is
where networks operate. As the load grows, the two solutions approach each
other. They meet when the expression under the root is zero, and beyond that
load there is no solution. Drawn against the load, the voltage makes a
curve shaped like a nose: the *PV curve*.

If the load has a fixed power factor, $Q = P\tan\varphi$, the tip of the nose is
at

$$
P_\text{max} = \frac{E^2}{2x}\left(\sqrt{1 + \tan^2\varphi} - \tan\varphi\right)
= \frac{E^2}{2x}\,\frac{\cos\varphi}{1 + \sin\varphi}, \qquad
V = \frac{E}{\sqrt{2\,(1 + \sin\varphi)}}.
$$

::interactive[The PV curve of a load behind a reactance, from the equations above, with a source voltage of 1 pu. The solid part is the high-voltage solution, the dashed part the low-voltage one.]{component="pv-curve" x=0.1 p=3}

Three things are worth trying:

- Raise the load slowly. Far from the nose the voltage hardly moves; close to it,
  it falls faster and faster.
- Double the reactance, as when one of two parallel lines trips. The maximum
  halves. An outage can turn a comfortable load into one without a solution.
- Change the power factor. Reactive power drawn by the load lowers the maximum;
  a leading load, or capacitors next to it, raises it. It also raises the voltage
  at the nose, so that a network with many capacitors can be close to collapse at
  a voltage that looks normal.

::::example[Maximum load behind a reactance]
A load is fed from a source of 1 pu through $x = 0.1$ pu on a 100 MVA base. Find
the largest load and the voltage at that point, for power factor 1 and for 0.95
lagging.

:::solution
At power factor 1, $\tan\varphi = 0$ and $P_\text{max} = 1/(2 \cdot 0.1) = 5$ pu,
or 500 MW. The root is zero there, so
$V = \sqrt{E^2/2} = 0.707$ pu.

At 0.95 lagging, $\tan\varphi = 0.3287$ and

$$
P_\text{max} = 5\left(\sqrt{1 + 0.3287^2} - 0.3287\right) = 3.62\ \text{pu},
\quad
V = \sqrt{0.5 - 3.62 \cdot 0.3287 \cdot 0.1} = 0.617\ \text{pu}.
$$

A modest amount of reactive power costs 138 MW of the 500 MW.
:::
::::

## Voltage collapse in a real network

A network with many buses has no formula for the nose, but the picture is the
same: scale all loads up, and at some point the two solutions meet. There the
Jacobian of chapter 4 is singular, so Newton-Raphson fails *near* the limit as
well as beyond it. A failed power flow therefore does not tell where the limit
is.

A *continuation power flow* solves this. It treats the load factor $\lambda$ as
one more unknown and follows the curve step by step: predict the next point
along the tangent, then correct it with Newton's method. The extended system
stays regular at the nose, so the method can go around it onto the lower part.

For the IEEE 14-bus network, with loads and generation growing together, the
engine finds, for a load of 259 MW at the start:

| Largest load | Intact | Without branch 1-2 |
|:--|--:|--:|
| Any reactive power from the generators | 943 MW | 296 MW |
| Limits of the generators at buses 2, 3, 6 and 8 enforced | 410 MW | 215 MW |

One line makes the difference between a comfortable margin and hardly any. With the reactive limits,
the network without that line cannot even supply its present load. (The second row was found with
repeated power flows, with no limit on the slack bus; the continuation power flow of the lab does
not enforce limits.)

::tool[Trace the PV curves of the IEEE 14-bus network]{href="/engineer/lab?case=pglib_case14_ieee&experiment=maximum-loading&direction=load_and_generation&run=1"}

How much reactive load one bus can still take is shown by its [QV curve](/learn/guides/qv-curve-python).

:::warning[The nose is not the operating limit]
Networks leave their permitted range long before the nose. In the intact IEEE
14-bus network the first voltage falls below 0.94 pu at 1.36 times the load,
while the nose is at 3.64 times. And that nose lets the generators supply any
amount of reactive power: with their limits it comes at 1.58 times the load.
:::

## Self-test

::::quiz
A branch that carries 100 MW trips. What happens to the 100 MW?

- [ ] The generators reduce their output by 100 MW
- [x] It moves to the parallel paths, divided according to their impedances
- [ ] The load behind it always falls by 100 MW

:::answer
Loads and set points stay the same, so the power takes the remaining paths. Only
if no path remains is the load behind the branch cut off.
:::
::::

::::quiz
A network has 186 branches. How many power flows does a full N-2 screening of
its branches take?

- [ ] 372
- [x] 17,205
- [ ] 34,596

:::answer
Each pair counts once: $186 \cdot 185 / 2 = 17205$. This is the IEEE 118-bus
network, and OpenFlux can screen all of these pairs.
:::
::::

::::quiz
Two equal parallel lines feed a load with power factor 1 from a stiff source.
One line trips. What happens to the largest load that can be supplied?

- [ ] Nothing, as long as the other line is below its thermal rating
- [x] It halves
- [ ] It falls to a quarter

:::answer
The reactance doubles, and $P_\text{max} = E^2/(2x)$ is inversely proportional to
it.
:::
::::

::::quiz
Why does a continuation power flow find the nose of the PV curve when repeated
Newton-Raphson power flows with a growing load cannot?

:::answer
At the nose the Jacobian of the power flow is singular, so Newton's method fails
close to it. The continuation method adds the load factor as an unknown and an
equation that fixes the step along the curve. The extended Jacobian is regular at
the nose, and the method can pass it.
:::
::::

::::quiz
A bus has a voltage of 0.98 pu. Is it far from voltage collapse?

:::answer
Not necessarily. Capacitors and other local sources of reactive power raise the
whole curve, including the voltage at the nose. The distance to collapse is
measured in megawatts of load, not by the voltage at one moment.
:::
::::
