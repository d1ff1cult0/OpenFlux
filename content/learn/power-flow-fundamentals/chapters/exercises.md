# Exercises with solutions

Fourteen exercises on the six chapters, ordered by chapter. All but the last two need only a
calculator; the [formula sheet](/learn/power-flow-fundamentals/formulas) has the formulas. Try each one before you
open its solution: getting stuck shows what to read again.
For shorter ones with new numbers every time, see the [practice problems](/learn/practice).

The base is 100 MVA unless stated otherwise. The results of the network calculations were checked with the OpenFlux
engine.

## The per-unit system

::::example[1. A cable behind a transformer]
A load of 10 MW and 3 Mvar is fed from a 150 kV grid through a transformer of 40 MVA, 150/15 kV, with a
short-circuit voltage of 12%, and 8 km of 15 kV cable with $0.12 + j0.10\ \Omega/\text{km}$. The grid holds
1 pu. Find all impedances in per unit, and the voltage at the load, first with the approximation
$\Delta V \approx RP + XQ$ of [chapter 2](/learn/power-flow-fundamentals/three-phase#the-voltage-drop-over-a-line) and then exactly. Neglect the resistance of the transformer and the capacitance
of the cable.

:::solution
On the system base the transformer has $x_T = 0.12 \cdot 100/40 = 0.30$ pu. The base impedance at 15 kV is
$15^2/100 = 2.25\ \Omega$, so the cable has

$$
z_C = \frac{8\,(0.12 + j0.10)}{2.25} = 0.4267 + j0.3556\ \text{pu}.
$$

Together $R = 0.4267$ and $X = 0.6556$ pu. The load is $P = 0.10$ and $Q = 0.03$ pu:

$$
\Delta V \approx 0.4267 \cdot 0.10 + 0.6556 \cdot 0.03 = 0.0623\ \text{pu}, \qquad V \approx 0.938\ \text{pu}.
$$

The exact voltage follows from the same chapter: with 1 pu at the start,
$1 = \left(V + (RP + XQ)/V\right)^2 + \left((XP - RQ)/V\right)^2$. Multiplied by $V^2$ and worked out, that is
$V^4 + \left(2(RP + XQ) - 1\right)V^2 + (R^2 + X^2)(P^2 + Q^2) = 0$. The coefficients are $-0.8753$ and
$0.00667$, and the larger root is $V^2 = 0.8676$, so $V = 0.931$ pu or 13.97 kV.

The approximation is 0.6 percentage points too optimistic, because it uses 1 pu for the voltage at the
load, where it is lower and the current higher. In a cable $R$ is larger than $X$, so here the
active power causes most of the drop.
:::
::::

## Three-phase systems

::::example[2. Improving the power factor]
A factory takes 10 MW at 15 kV with a power factor of 0.90 lagging. Find the line current, the capacitor
bank that brings the power factor to 0.98, and how much the losses in the cable fall.

:::solution
$$
I = \frac{P}{\sqrt{3}\,U\cos\varphi} = \frac{10 \cdot 10^6}{\sqrt{3} \cdot 15\,000 \cdot 0.90} = 428\ \text{A}.
$$

The reactive power is $Q = P\tan\varphi = 10 \cdot 0.4843 = 4.84$ Mvar. At a power factor of 0.98 it may be
$10 \cdot 0.2031 = 2.03$ Mvar, so the bank has to deliver 2.81 Mvar at 15 kV.

The current falls to $428 \cdot 0.90/0.98 = 393$ A. The losses go with its square:
$(0.90/0.98)^2 = 0.843$, a reduction of 15.7%.
:::
::::

## Lines, transformers and the admittance matrix

::::example[3. The voltage at the end of an unloaded line]
A 380 kV line of 200 km has $x = 0.30\ \Omega/\text{km}$ and a shunt susceptance of
$3.8\ \mu\text{S/km}$. Neglect its resistance. The voltage at the sending end is 380 kV and the other end
is open. Find the voltage there, the reactive power of the line, the reactor that brings the open end back to
380 kV, and the load at which the line needs no reactive power at all.

:::solution
$X = 60\ \Omega$ and $B = 760\ \mu\text{S}$. In the pi model the current through $X$ is the one that the half
susceptance at the open end draws, so

$$
V_s = \left(1 - \frac{XB}{2}\right) V_r = (1 - 0.0228)\,V_r
\quad\Rightarrow\quad V_r = 1.0233\,V_s = 388.9\ \text{kV}.
$$

An unloaded line *raises* the voltage; this is the Ferranti effect. At 380 kV the line produces
$380^2 \cdot 760 \cdot 10^{-6} = 110$ Mvar.

With equal voltages at both ends no current flows through $X$. The reactor then has to take in all that the
half susceptance at its end produces: 55 Mvar.

The line is balanced when its inductance takes in what its capacitance produces, $I^2X = V^2B$. That is so
for a load equal to the *surge impedance* $\sqrt{X/B} = 281\ \Omega$, and for a power of
$380^2/281 = 514$ MW, the *natural load*. Below it a line is a source of reactive power, above it a consumer.

The [transmission line calculator](/engineer/transmission-line) does this for your own line, with and without
load. With 388.9 kV and 0 MW at the open end and the data above, the medium model gives 380 kV at the start.
:::
::::

::::example[4. Two transformers with different taps]
Two transformers with $x = 0.10$ pu each work in parallel between bus 1, at 1 pu, and bus 2. One has
$\tau = 1$, the other was left at $\tau = 1.05$. Find the voltage at bus 2 and the reactive power that
circulates, without load.

:::solution
Behind the ideal transformers the voltages are 1 and $1/1.05 = 0.9524$ pu. Both reactances are equal, so bus
2 is in the middle: $V_2 = 0.9762$ pu. The current around the loop is

$$
I = \frac{1 - 0.9524}{j\,(0.10 + 0.10)} = -j0.238\ \text{pu}.
$$

The first transformer sends $0.9762 \cdot 0.238 = 0.232$ pu, 23.2 Mvar, into bus 2, and the second takes it
back. No load gets anything of it. On a rating of 100 MVA it is almost a quarter of the capacity
of both. A difference in *taps* drives reactive power around the loop; a difference in *phase shift* would
drive active power.
:::
::::

::::example[5. The admittance matrix of the two transformers]
Write down the admittance matrix of the network of exercise 4. Is it symmetric? What would make it
asymmetric?

:::solution
Each transformer has $y = 1/(j0.10) = -j10$ pu. With bus 1 as the from bus:

$$
\begin{aligned}
Y_{11} &= -j10 - \frac{j10}{1.05^2} = -j19.070, \\
Y_{12} &= Y_{21} = j10 + \frac{j10}{1.05} = j19.524, \\
Y_{22} &= -j10 - j10 = -j20.
\end{aligned}
$$

It is symmetric, because the ratios are real. With a phase shift, $Y_{12}$ has $1/N^*$ and $Y_{21}$ has $1/N$, and
they differ. The rows do not add up to zero, although there is no shunt: a ratio other than 1 acts
like one at each end.

Without load, $Y_{21}V_1 + Y_{22}V_2 = 0$ gives $V_2 = 19.524/20 = 0.9762$ pu, as before.
:::
::::

## The power-flow problem

::::example[6. How many equations?]
The IEEE 118-bus network has one slack bus and 53 other buses with a generator that holds the voltage. How
many unknowns does the power flow have? How many are left when five generators reach a reactive limit? How many
does the DC power flow have?

:::solution
There are $118 - 1 = 117$ unknown angles, and $118 - 54 = 64$ unknown magnitudes at the PQ buses: 181 unknowns
and as many equations. Each generator at a limit turns its bus into a PQ bus and adds a magnitude, so there are
186. The DC power flow has only the 117 angles.
:::
::::

::::example[7. Two Newton-Raphson iterations]
A line with $r = 0.02$ and $x = 0.10$ pu connects the slack bus, 1 pu at 0°, to a load of 80 MW and 30 Mvar.
Do two iterations of Newton-Raphson from a flat start.

:::solution
With $y = 1/(0.02 + j0.10) = 1.9231 - j9.6154$ the elements for bus 2 are $G_{22} = 1.9231$, $B_{22} = -9.6154$,
$G_{21} = -1.9231$ and $B_{21} = 9.6154$. The unknowns are $\theta$ and $V$ of bus 2, and

$$
\begin{aligned}
P &= 1.9231\,V^2 + V(-1.9231\cos\theta + 9.6154\sin\theta), \\
Q &= 9.6154\,V^2 + V(-1.9231\sin\theta - 9.6154\cos\theta).
\end{aligned}
$$

The specified values are $P^\text{spec} = -0.8$ and $Q^\text{spec} = -0.3$.

**First iteration.** At $\theta = 0$, $V = 1$ both $P$ and $Q$ are 0, so $F = (0.8,\ 0.3)$ and

$$
\begin{bmatrix} 9.6154 & 1.9231 \\ -1.9231 & 9.6154 \end{bmatrix}
\begin{bmatrix} \Delta\theta \\ \Delta V \end{bmatrix}
= -\begin{bmatrix} 0.8 \\ 0.3 \end{bmatrix}
\quad\Rightarrow\quad \Delta\theta = -0.0740,\ \Delta V = -0.0460.
$$

The new estimate is $\theta = -0.0740$ rad and $V = 0.9540$ pu.

**Second iteration.** Now $P = -0.7576$ and $Q = -0.2612$, so $F = (0.0424,\ 0.0388)$: the largest mismatch went
from 0.8 to 0.042. With the diagonal formulas of [chapter 4](/learn/power-flow-fundamentals/power-flow#the-elements-of-the-jacobian),

$$
J = \begin{bmatrix} 9.0123 & 1.0405 \\ -2.5078 & 8.8993 \end{bmatrix},
\qquad \Delta\theta = -0.0041,\ \Delta V = -0.0055,
$$

so $\theta = -0.0781$ rad, or $-4.47°$, and $V = 0.9485$ pu. The mismatch is now 0.0003 pu. The exact solution is
$V = 0.94845$ pu at $-4.475°$: two iterations give four digits.
:::
::::

::::example[8. A limit on a line in the DC power flow]
In the three-bus network of chapter 4, bus 2 injects 40 MW and bus 3 draws a load $L$. Line 2-3 may carry
50 MW. Use the PTDF table of [chapter 5](/learn/power-flow-fundamentals/security#where-the-flow-goes) to find the
largest $L$. How much does it change for each MW more from bus 2?

:::solution
The factors of line 2-3 are 0.231 for bus 2 and $-0.308$ for bus 3, where the injection is $-L$:

$$
P_{23} = 0.231 \cdot 40 + 0.308\,L \le 50 \quad\Rightarrow\quad L \le \frac{50 - 9.23}{0.308} = 132.5\ \text{MW}.
$$

One more MW from bus 2 adds 0.231 MW to the line, so $L$ has to fall by $0.231/0.308 = 0.75$ MW. The generator
at bus 2 is closer to the load, but its power takes the line that is full. This is why a market needs the
network in its calculation.
:::
::::

## Security and voltage collapse

::::example[9. Three lines in parallel]
Three lines connect a power station to the grid, with reactances of 0.10, 0.10 and 0.20 pu and a rating of
150 MW each. Use the DC approximation. How much can the station deliver with all lines in service, and how much
if the loss of any line may not overload another?

:::solution
The flows are in proportion to $1/x$, so 10, 10 and 5: the lines take 40, 40 and 20% of the power. The first
two reach 150 MW at $150/0.40 = 375$ MW.

Without one of the first two lines the others have 10 and 5, and take two thirds and one third. The limit is
$150 \cdot 3/2 = 225$ MW. Without the third line the first two take half each, for a limit of 300 MW. The N-1
limit is 225 MW, 60% of what the intact lines could carry.

In terms of factors: when a first line trips, its flow of $0.40P$ goes to the other two with
$\text{LODF} = 2/3$ and $1/3$. The second line then has $0.40P + \tfrac{2}{3} \cdot 0.40P = \tfrac{2}{3}P$.
:::
::::

::::example[10. The nose for two power factors]
A load is fed through a reactance of 0.20 pu from a source of 1 pu. Find the largest power and the voltage at which
it occurs, for a power factor of 1 and of 0.95 lagging. What does this say about a normal voltage as a sign of
safety?

:::solution
With $Q = P\tan\varphi$ the two solutions for $V^2$ in [chapter 5](/learn/power-flow-fundamentals/security#how-much-power-can-a-line-carry)
meet where the expression under the root is zero, at

$$
P_\text{max} = \frac{E^2}{2x}\,\frac{\cos\varphi}{1 + \sin\varphi}, \qquad
V = \frac{E}{\sqrt{2\,(1 + \sin\varphi)}}.
$$

For a power factor of 1 that is 2.50 pu at 0.707 pu. For 0.95, $\sin\varphi = 0.312$, and the limit is 1.81 pu at
0.617 pu. A small amount of reactive power takes away 28% of the limit.

Capacitors at the load bring the limit back, and also raise the voltage at the nose. With enough of them the
nose lies at a voltage that looks normal, so the voltage alone does not tell how far away the collapse is.
:::
::::

## A year of operation

::::example[11. Losses from a load duration curve]
A line has losses of 4 MW at its peak load of 100 MW. In a year the load is 100 MW for 2,000 hours, 60 MW
for 4,000 hours and 35 MW for the other 2,760. Find the energy, the load factor and the loss of energy. How far
off is an estimate with the average load?

:::solution
The energy is $100 \cdot 2000 + 60 \cdot 4000 + 35 \cdot 2760 = 536.6$ GWh. The average load is
$536.6 \cdot 10^3/8760 = 61.3$ MW, so the load factor is 0.613.

The losses go with the square of the load:

$$
4\,(1^2 \cdot 2000 + 0.6^2 \cdot 4000 + 0.35^2 \cdot 2760) = 15.1\ \text{GWh},
$$

2.8% of the energy. The average load would give $4 \cdot 0.613^2 \cdot 8760 = 13.1$ GWh, 13% too little: the
average of a square is larger than the square of the average.
:::
::::

::::example[12. What an hour of overload is worth]
A line of 380 kV is overloaded by 60 MW in 150 hours of a year. It can be relieved by redispatch: a cheap
generator lowers its output and an expensive one on the other side of the line raises it, at a difference of
€70 per MWh. Per MW moved, the line is relieved by 0.40 MW. Find the cost per year. A reinforcement
costs €1.2 million per year. Is it worth it? The prices are made up for this exercise.

:::solution
To take 60 MW off the line, $60/0.40 = 150$ MW has to move. Over 150 hours that is 22,500 MWh, and
€1.575 million per year. The reinforcement is cheaper by €375,000 per year.

The answer hangs on the factor. With generators that relieve the line by 0.60 MW per MW, redispatch costs
€1.05 million, less than the reinforcement. The factor is a difference of two PTDFs, so it depends on
where the two generators are.
:::
::::

## With the computer

::::example[13. How much load before the voltage is too low?]
Open the IEEE 14-bus network in the grid workbench. At which load does the lowest voltage fall below 0.95 pu, and
by how much have the losses grown by then? Lower the reactive power of the load at that bus to 0 and see what
changes.

::tool[Open the IEEE 14-bus network]{href="/engineer/grid?case=pglib_case14_ieee"}

:::solution
At 121% the voltage at bus 14 is 0.9498 pu. The losses have grown from 16.7 to 25.5 MW, by 53% for 21% more
load. Without the reactive power of the load at bus 14, 5 Mvar at 100%, the voltage at bus 14 is 0.963
pu. Bus 14 is far from every generator that holds its voltage, so the reactive power has to come
from far away, and it is cheaper to produce it on the spot.
:::
::::

::::example[14. The weak spot of the IEEE 30-bus network]
Screen all branch outages of the IEEE 30-bus network with an AC power flow. Which outage gives the lowest
voltage, and why? Which outage cuts off a load? Why is N-1 security not required there in practice?

::tool[Screen the IEEE 30-bus network]{href="/engineer/lab?case=pglib_case30_ieee&experiment=n-1&method=ac&run=1"}

:::solution
The outage of branch 28-27 gives 0.787 pu at bus 30. This transformer feeds buses 25, 26, 27, 29 and
30, a load of 16.5 MW far from every generator. Without it, their power has to come over the lines from bus 24
to 25 and on to 27, with a high impedance and more resistance than transmission lines usually have.

The outage of branch 25-26 cuts off bus 26 with 3.5 MW. It is a *radial* connection, and no change of
generation can make up for it. For a small load the cost of a second line is often higher than that
of the interruptions, so grid codes ask for N-1 security only above a certain size of load.

Branch 1-2 is loaded to 129% before any outage. The set points of this case are not those of a real operator, so
the overload is there in the results of most outages. The lab counts overloads that were there before apart from
new ones.
:::
::::
