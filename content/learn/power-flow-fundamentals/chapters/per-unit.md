# The per-unit system

A transmission network contains equipment at many voltage levels: 400 kV and
220 kV lines, 150 kV and 70 kV networks, 36 kV and 10 kV distribution, and
generator terminals between about 10 and 25 kV. Written in volts, ohms and
amperes, comparable quantities look very different at each level, and every
transformer in a hand calculation multiplies impedances by a squared voltage
ratio.

The per-unit system removes both problems. Every quantity is divided by a
*base value* of the same dimension. Normal operating values then lie close to
1, and transformers at their rated ratio drop out of the equations.

## Base quantities

Only two bases are chosen freely; the others follow from circuit laws. For a
three-phase network the usual choice is:

- one three-phase base power $S_\text{base}$ for the whole network, commonly
  100 MVA;
- one line-to-line base voltage $V_\text{base}$ per voltage level, normally
  the nominal voltage of that level.

From these two,

$$
Z_\text{base} = \frac{V_\text{base}^2}{S_\text{base}}, \qquad
Y_\text{base} = \frac{1}{Z_\text{base}}, \qquad
I_\text{base} = \frac{S_\text{base}}{\sqrt{3}\,V_\text{base}}.
$$

With $V_\text{base}$ in kV and $S_\text{base}$ in MVA, $Z_\text{base}$ comes
out in ohm and $I_\text{base}$ in kA. The $\sqrt{3}$ belongs to three-phase power with a line-to-line voltage;
[chapter 2](/learn/power-flow-fundamentals/three-phase#three-phase-power) shows why. A per-unit value is the actual value
divided by its base:

$$
x_\text{pu} = \frac{x}{x_\text{base}}.
$$

The bases are real numbers, so a complex quantity keeps its angle: the real
and imaginary parts are divided by the same base.

:::note[One phase or three, the same number]
The per-phase base power is $S_\text{base}/3$ and the line-to-neutral base
voltage is $V_\text{base}/\sqrt{3}$. They give the same base impedance,
$(V_\text{base}/\sqrt{3})^2 / (S_\text{base}/3) = V_\text{base}^2/S_\text{base}$.
A per-unit voltage is therefore the same whether it is read line to line or
line to neutral, and the balanced three-phase power equation becomes
$S = V I^*$ in per unit, without a factor 3 or $\sqrt{3}$.
:::

:::keyidea[Why engineers use per unit]
- Values cluster around 1. A bus voltage of 0.93 pu is recognisably low at
  any voltage level.
- An impedance has the same per-unit value on both sides of a transformer, so
  ideal transformers at their rated ratio disappear from the circuit.
- Impedances of equipment, given on its own rating, fall in narrow ranges. A
  power transformer's leakage reactance is typically between about 0.05 and
  0.2 pu on its rating, so a value of 20 pu points to a data error.
- Balanced three-phase power equations lose their $\sqrt{3}$ factors.
:::

::::example[A 150 kV line on a 100 MVA base]
A 150 kV overhead line has a series impedance of $9 + j45\ \Omega$. Express
it in per unit on a 100 MVA base, and express a line current of 300 A in per
unit.

:::solution
The base impedance and base current at 150 kV are

$$
Z_\text{base} = \frac{150^2}{100} = 225\ \Omega, \qquad
I_\text{base} = \frac{100}{\sqrt{3}\cdot 150} = 0.3849\ \text{kA}.
$$

So

$$
Z_\text{pu} = \frac{9 + j45}{225} = 0.04 + j0.2\ \text{pu}, \qquad
I_\text{pu} = \frac{300}{384.9} = 0.78\ \text{pu}.
$$
:::
::::

The calculator below repeats these steps for any base and impedance. Change
the base power to 1000 MVA and see the per-unit impedance grow tenfold: per
unit values only mean something together with their base.

::interactive[Per-unit conversion on any base. The steps update as you type.]{component="per-unit" sbase=100 vbase=150 r=9 x=45}

## Transformers in per unit

An ideal transformer with rated voltages $V_1 : V_2$ transforms an impedance
$Z$ on side 1 into

$$
Z' = Z \left(\frac{V_2}{V_1}\right)^2
$$

seen from side 2. If the base voltages on the two sides are chosen in the same
ratio as the rated voltages, and the base power is common, the base impedances
scale by exactly the same factor:

$$
Z_\text{base,2} = \frac{V_2^2}{S_\text{base}} = Z_\text{base,1}\left(\frac{V_2}{V_1}\right)^2
\quad\Rightarrow\quad
\frac{Z'}{Z_\text{base,2}} = \frac{Z}{Z_\text{base,1}}.
$$

The per-unit impedance is the same on both sides, and the ideal transformer
becomes a 1 : 1 connection that can be left out. Only the transformer's
leakage impedance remains, as a series element.

::interactive[The impedance of the example, seen through a 150/36 kV transformer.]{component="per-unit" sbase=100 vbase=150 r=9 x=45 v2=36 transformer}

When the actual turns ratio differs from the ratio of the base voltages,
because a tap changer has moved or because the transformer's rated voltages
differ from the nominal voltages of the network, an ideal transformer with an
*off-nominal* ratio $\tau$ close to 1 remains in the per-unit circuit. This is
the tap ratio of the branch model in [chapter 3](/learn/power-flow-fundamentals/network-model).

## Changing base

Manufacturers state the impedance of a generator or transformer in per unit on
the equipment's own rating. To use it in a network model, convert it to the
system base. The impedance in ohm does not change, so

$$
z_\text{new} = z_\text{old}\,
\frac{S_\text{base,new}}{S_\text{base,old}}
\left(\frac{V_\text{base,old}}{V_\text{base,new}}\right)^2.
$$

::::example[A transformer on its own rating]
A 50 MVA, 150/36 kV transformer has a leakage reactance of 0.1 pu on its
rating. Find the reactance on a 100 MVA system base with base voltages of
150 kV and 36 kV.

:::solution
The rated voltages equal the base voltages, so only the power ratio counts:

$$
x = 0.1 \cdot \frac{100}{50} \cdot 1^2 = 0.2\ \text{pu}.
$$

As a check in ohm on the 150 kV side: $0.1 \cdot 150^2/50 = 45\ \Omega$, and
on the system base $45/225 = 0.2$ pu.
:::
::::

::interactive[Converting a rating-based reactance to the system base.]{component="per-unit" sbase=100 vbase=150 srated=50 zrated=0.1 changebase}

A datasheet gives a transformer as a *short-circuit voltage* and losses, and a line in ohm per kilometre. The
short-circuit voltage, in percent, is the size of the leakage impedance on the transformer's own rating: 12% is 0.12 pu.
The calculator for lines and transformers turns those into the values of a network file.

::tool[Calculate the per-unit data of a line or transformer]{href="/engineer/per-unit"}

## Per unit in OpenFlux

Network files for the OpenFlux engine store branch resistance, reactance and
charging susceptance in per unit on the network's base power (`base_mva`,
100 MVA in every case of the library), and each bus has its own base voltage.
Loads and generator outputs are given in MW and Mvar, and the engine divides
them by the base power. Results come back as voltages in per unit and powers
in MW and Mvar. The [engine specification](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/power-flow.md)
lists the conventions.

## Self-test

::::quiz
What is the base impedance of a 400 kV network on a 1000 MVA base?

- [x] $160\ \Omega$
- [ ] $92.4\ \Omega$
- [ ] $1600\ \Omega$
- [ ] $0.4\ \Omega$

:::answer
$Z_\text{base} = 400^2/1000 = 160\ \Omega$. The value $92.4\ \Omega$ comes
from wrongly dividing by an extra $\sqrt{3}$.
:::
::::

::::quiz
A voltage of 141 kV is measured on a 150 kV bus. What is it in per unit?

- [ ] 1.06 pu
- [x] 0.94 pu
- [ ] 0.81 pu

:::answer
$141/150 = 0.94$ pu: low, but within the 0.9 to 1.1 pu band often used as a
limit in planning studies.
:::
::::

::::quiz
A reactance is 0.2 pu on a 100 MVA base. What is it on a 200 MVA base at the
same base voltage?

- [ ] 0.1 pu
- [x] 0.4 pu
- [ ] 0.2 pu

:::answer
$z_\text{new} = 0.2 \cdot 200/100 = 0.4$ pu. A larger base power means a
smaller base impedance, so the same ohmic value is a larger per-unit number.
:::
::::

::::quiz
Why can an ideal transformer at its rated ratio be left out of a per-unit
network model?

:::answer
Because the base voltages on its two sides are chosen in the ratio of its
rated voltages. An impedance referred through the transformer changes by
$(V_2/V_1)^2$, and the base impedance changes by the same factor, so the
per-unit value is identical on both sides. Only an off-nominal ratio, the
difference between the actual ratio and the ratio of the bases, remains.
:::
::::
