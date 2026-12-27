# Balanced three-phase systems

Almost all electrical energy is generated, transmitted and distributed as
three-phase alternating current. Three conductors carry sinusoidal voltages of
equal magnitude, shifted by a third of a period. This chapter introduces the
notation needed to work with them, and shows why a balanced three-phase
network can be analysed one phase at a time.

## Phasors

In steady state at frequency $f$ (50 Hz in Europe), every voltage and current
is a sinusoid with angular frequency $\omega = 2\pi f$:

$$
v(t) = \sqrt{2}\,|V| \cos(\omega t + \theta).
$$

All quantities share $\omega$, so only the magnitude and the phase angle
distinguish them. The *phasor* $V = |V| e^{j\theta} = |V|\angle\theta$
collects both. Power engineers use the RMS value $|V|$ as the magnitude,
which is why the $\sqrt{2}$ appears above. Differentiation in time becomes a
multiplication by $j\omega$, so an inductor has impedance $j\omega L$ and a
capacitor $1/(j\omega C)$, and circuit laws hold for phasors just as for DC
quantities.

## Complex power

With a voltage $V$ across an element and a current $I$ into it, the
*complex power* is

$$
S = V I^* = P + jQ,
$$

where $I^*$ is the complex conjugate. $P$ (W) is the average power, the
energy actually transferred. $Q$ (var) is the reactive power, which
oscillates between source and load without net transfer but still loads
conductors and transformers. With this convention an inductive load, whose
current lags the voltage, absorbs positive $Q$; a capacitor absorbs negative
$Q$, which means it supplies reactive power. The apparent power $|S|$ (VA)
determines the current, and so the thermal loading of equipment.

The *power factor* is the share of the apparent power that is active,
$\cos\varphi = P/|S|$, where $\varphi$ is the angle of the voltage minus that of the
current. It is called lagging if the current lags the voltage, as in most loads. The
reactive power is then $Q = P\tan\varphi$. A capacitor next to the load supplies a part of
that $Q$, so that the line to it carries less current for the same $P$.

## Balanced sets

A balanced three-phase voltage set has equal magnitudes and phase angles
$120°$ apart. In the usual positive (abc) sequence,

$$
V_a = |V|\angle 0°, \qquad V_b = |V|\angle{-120°}, \qquad V_c = |V|\angle{+120°}.
$$

Two properties make balanced sets convenient. First, the three phasors add up
to zero, so in a balanced star (wye) connection no current flows in the
neutral. Second, the line-to-line voltages are larger by $\sqrt{3}$ and lead
by $30°$:

$$
V_{ab} = V_a - V_b = \sqrt{3}\,V_a\,\angle 30°.
$$

The nominal voltage of a network, 400 kV or 230 V, is conventionally the
line-to-line value for transmission and the line-to-neutral value for
low-voltage supply. A 230 V household supply corresponds to
$230\sqrt{3} = 398 \approx 400$ V between phases.

Use the figure below to explore: drag the sliders, and watch the sum of the
phasors (dashed) stay at zero only while the set is balanced. The waveforms
are drawn with an amplitude equal to the phasor magnitude.

::interactive[Three phase voltages, their sum, and their symmetrical components. Start from a balanced set and change one phase.]{component="three-phase" preset="balanced"}

## Three-phase power

The power delivered by a balanced three-phase circuit is three times the
power of one phase. With line-to-neutral voltage $V_\text{ph}$ and line
current $I_L$,

$$
S_{3\phi} = 3\,V_\text{ph} I_L^*, \qquad
|S_{3\phi}| = 3\,|V_\text{ph}|\,|I_L| = \sqrt{3}\,|V_\text{LL}|\,|I_L|.
$$

In a line with resistance $R$ per phase the losses are $3R|I_L|^2$: each of the three
conductors has its own.

Unlike single-phase power, the instantaneous power of a balanced three-phase
circuit does not pulsate: the three $\cos^2$ terms add to a constant. This is
one reason rotating machines run smoothly on three-phase supply.

::::example[The capacity of a 400 kV circuit]
A 400 kV line carries 1000 A per phase. What apparent power does it
transport? What is that in per unit on a 100 MVA base?

:::solution
$$
|S| = \sqrt{3} \cdot 400\ \text{kV} \cdot 1\ \text{kA} = 692.8\ \text{MVA},
\qquad |S|_\text{pu} = 6.928\ \text{pu}.
$$

The same result in per unit, with $I_\text{base} = 100/(\sqrt{3}\cdot 400) = 0.1443$ kA:
$|V| = 1$ pu, $|I| = 1/0.1443 = 6.928$ pu, and $|S| = |V||I| = 6.928$ pu,
without any $\sqrt{3}$.
:::
::::

## The per-phase equivalent

In a balanced network, every phase carries the same currents and voltages,
shifted by $\pm 120°$. Solving one phase is enough; the other two follow by
rotation. A delta-connected load or source is first replaced by its
equivalent star, with $Z_Y = Z_\Delta/3$. Combined with the per-unit system of
[chapter 1](/learn/power-flow-fundamentals/per-unit), the result is a
single-phase circuit in which $S = VI^*$ holds directly.

Power-flow programs, including the OpenFlux engine, work on this
*positive-sequence* single-phase equivalent. The model is valid only as long
as the network is balanced.

## The voltage drop over a line

A line with resistance $R$ and reactance $X$ feeds a load $P + jQ$ at voltage $V_2$. What
voltage does the start of the line need? Take $V_2$ as the reference, with angle 0. From
$S = V_2 I^*$ the current is $I = (P - jQ)/V_2$, and

$$
V_1 = V_2 + (R + jX)\,I = V_2 + \frac{RP + XQ}{V_2} + j\,\frac{XP - RQ}{V_2}.
$$

The first fraction is in line with $V_2$ and makes most of the difference in magnitude. The
second is at right angles to it and makes most of the angle. For a small drop, therefore,

$$
|V_1| - |V_2| \approx \frac{RP + XQ}{|V_2|}.
$$

In a high-voltage line $X$ is much larger than $R$: reactive power then decides the
voltage difference and active power the angle. The equations hold in per unit, and also with line-to-line voltages
in kV, the power of three phases in MW and Mvar, and $R$ and $X$ in ohm per phase.

::::example[The voltage at the start of a 150 kV line]
The line of chapter 1, with $9 + j45\ \Omega$, feeds a load of 60 MW and 20 Mvar at 150 kV. Find
the voltage at its start.

:::solution
$$
V_1 = 150 + \frac{9 \cdot 60 + 45 \cdot 20}{150} + j\,\frac{45 \cdot 60 - 9 \cdot 20}{150}
= 150 + 9.6 + j16.8\ \text{kV},
$$

so $|V_1| = \sqrt{159.6^2 + 16.8^2} = 160.5$ kV, and it leads by $\arctan(16.8/159.6) = 6.0°$. The approximation
gives 159.6 kV.
:::
::::

## Unbalance and symmetrical components

Real networks are never perfectly balanced: single-phase loads, untransposed
lines and faults all break the symmetry. In 1918 Charles Fortescue showed
that any three phasors can be written as the sum of three balanced sets: a
*positive-sequence* set (abc rotation), a *negative-sequence* set (acb
rotation), and a *zero-sequence* set of three equal phasors. With the
operator $a = 1\angle 120°$,

$$
\begin{bmatrix} V_0 \\ V_1 \\ V_2 \end{bmatrix}
= \frac{1}{3}
\begin{bmatrix} 1 & 1 & 1 \\ 1 & a & a^2 \\ 1 & a^2 & a \end{bmatrix}
\begin{bmatrix} V_a \\ V_b \\ V_c \end{bmatrix}.
$$

A balanced positive-sequence set has only $V_1$. The negative-sequence
component $V_2$ measures unbalance: the European voltage-quality standard
EN 50160 limits $|V_2|/|V_1|$ to 2 % for 95 % of the 10-minute averages in a
week in most low- and medium-voltage networks. The zero-sequence component is
what drives current through a neutral or through earth.

Symmetrical components are the tool for short-circuit and protection studies,
which are outside this course; the
[short-circuit calculator](/engineer/short-circuit) shows how the three sequences give a fault current. The [symmetrical components calculator](/engineer/symmetrical-components) does the steps
with your own numbers. For now, try the presets in the figure above:
a dip on one phase, a lost phase and a reversed sequence each produce a
distinct mix of components.

## Self-test

::::quiz
What is the sum $V_a + V_b + V_c$ of a balanced three-phase voltage set?

- [ ] $3|V|$
- [x] $0$
- [ ] $\sqrt{3}|V|$

:::answer
Zero: three equal phasors $120°$ apart close a triangle. A balanced star
connection therefore needs no neutral current.
:::
::::

::::quiz
A three-phase motor draws 50 A at 400 V line to line with a power factor of
0.85. How much active power does it take?

- [x] 29.4 kW
- [ ] 17.0 kW
- [ ] 34.6 kW

:::answer
$P = \sqrt{3}\cdot 400 \cdot 50 \cdot 0.85 = 29.4$ kW. The apparent power is
$34.6$ kVA; $17.0$ kW would be the power of a single phase at 400 V, which
mixes line and phase quantities.
:::
::::

::::quiz
Phase a of a balanced 1 pu set is lost ($V_a = 0$), while $V_b$ and $V_c$ do
not change. What is the magnitude of the positive-sequence voltage? Check
your answer with the "Phase a lost" preset of the figure.

- [ ] 1 pu
- [x] 2/3 pu
- [ ] 1/3 pu

:::answer
$V_1 = \tfrac{1}{3}(0 + aV_b + a^2V_c) = \tfrac{1}{3}(1\angle 0° + 1\angle 0°) = \tfrac{2}{3}$ pu.
The negative- and zero-sequence components are each $1/3$ pu, so the
unbalance $|V_2|/|V_1|$ is 50 %.
:::
::::

::::quiz
Why may a power-flow program model a transmission network by a single phase?

:::answer
Because it assumes the network and its loads are balanced. Then all three
phases carry identical quantities shifted by $120°$, and the positive-sequence
equivalent describes the network completely. Unbalanced conditions, such as
single-phase faults, need the other sequence networks or a full three-phase
model.
:::
::::
