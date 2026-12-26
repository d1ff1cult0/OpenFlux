# Lines, transformers and the admittance matrix

A power-flow calculation needs a model of the network: which buses exist, how
they are connected, and how much current each connection carries for given
bus voltages. This chapter builds that model from two components, the line
and the transformer, and assembles them into the bus admittance matrix
$Y$.

## The pi model of a line

An overhead line or cable has series resistance and inductance along its
length, and capacitance between the conductors and to earth. For the
per-phase equivalent of [chapter 2](/learn/power-flow-fundamentals/three-phase),
these distributed parameters are lumped into a *pi model*: a series
impedance $z = r + jx$ between the two ends, and half of the total charging
susceptance $b$ at each end.

![The pi model: bus f and bus t joined by a series impedance r + jx, with a shunt susceptance jb/2 from each bus to ground](pi-model.svg "The pi model of a branch, in per unit. Currents are positive into the branch.")

The lumped model is accurate for overhead lines up to roughly 250 km at
50 Hz. For longer lines, the series and shunt values are corrected with
hyperbolic functions of the line length (the exact pi equivalent); the model's
shape stays the same.

The charging susceptance matters most for long lines and cables. A cable has
far more capacitance per kilometre than an overhead line, and its charging
current can use a large share of its thermal capacity.

## The transformer model

A two-winding transformer is modelled as its series leakage impedance
$r + jx$ in series with an ideal transformer. The magnetising branch draws a
small current and is usually neglected in power flow. As shown in
[chapter 1](/learn/power-flow-fundamentals/per-unit#transformers-in-per-unit),
the ideal transformer disappears at its rated ratio; what remains is an
off-nominal ratio $\tau$ (the tap ratio), and for a phase-shifting
transformer a phase shift $\theta_\text{sh}$.

OpenFlux, like MATPOWER, uses one branch model for both lines and
transformers: the pi model above behind an ideal transformer with the complex ratio
$N = \tau e^{j\theta_\text{sh}}$ at the from end. A line is the special case
$\tau = 1$, $\theta_\text{sh} = 0$.

![The branch model: bus f, an ideal transformer with ratio N to 1, an internal point x, and from there the pi model to bus t](transformer-branch.svg "The branch model for lines and transformers. Behind the ideal transformer the voltage is that of bus f divided by N.")

The ideal transformer divides the voltage by $N$ and passes on all power:

$$
V_x = \frac{V_f}{N}, \qquad V_f I_f^* = V_x I_x^*
\quad\Rightarrow\quad I_f = \frac{I_x}{N^*}.
$$

With a positive $\theta_\text{sh}$ the voltage $V_x$ therefore lags $V_f$ by that angle. Now write down
the currents into the pi model, with $y_s = 1/(r + jx)$:

$$
I_x = \left(y_s + j\tfrac{b}{2}\right) V_x - y_s V_t, \qquad
I_t = \left(y_s + j\tfrac{b}{2}\right) V_t - y_s V_x.
$$

Putting in $V_x = V_f/N$ and dividing the first equation by $N^*$ gives the branch currents in
terms of the voltages at its ends. The diagonal element at the from end has $N N^* = \tau^2$ under
it, the others $N$ or its conjugate:

$$
\begin{bmatrix} I_f \\ I_t \end{bmatrix} =
\begin{bmatrix} Y_{ff} & Y_{ft} \\ Y_{tf} & Y_{tt} \end{bmatrix}
\begin{bmatrix} V_f \\ V_t \end{bmatrix},
$$

$$
Y_{ff} = \frac{y_s + j b/2}{\tau^2}, \quad
Y_{ft} = \frac{-y_s}{\tau e^{-j\theta_\text{sh}}}, \quad
Y_{tf} = \frac{-y_s}{\tau e^{j\theta_\text{sh}}}, \quad
Y_{tt} = y_s + j\frac{b}{2}.
$$

These are the equations of the [engine specification](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/power-flow.md#2-branch-model).
Note that $Y_{ft} \ne Y_{tf}$ when $\theta_\text{sh} \ne 0$: a phase shifter
makes the network non-reciprocal. The guide
[Transformer tap ratio and phase shift in the Y-bus](/learn/guides/transformer-tap-y-bus) has these equations in Python, and what common
mistakes in them do.

## The bus admittance matrix

Kirchhoff's current law at every bus says that the current injected into a
bus by its generators and loads equals the sum of the currents leaving
through its branches and shunts. Writing each branch current with the
two-by-two matrix above and adding them per bus gives one linear system for
the whole network:

$$
I = Y V,
$$

where $I$ holds the bus current injections and $V$ the bus voltages. $Y$ is
assembled branch by branch: each branch adds its $Y_{ff}$ to the diagonal
entry of its from bus, $Y_{tt}$ to that of its to bus, and $Y_{ft}$ and
$Y_{tf}$ to the two off-diagonal entries. A shunt element (a capacitor bank or
reactor) at a bus adds its admittance to that bus's diagonal.

For lines without taps, this gives two rules that are easy to apply by hand:

- the diagonal entry $Y_{ii}$ is the sum of all admittances connected to bus
  $i$, including the charging halves and shunts;
- the off-diagonal entry $Y_{ik}$ is minus the series admittance between
  buses $i$ and $k$, and zero if they are not connected.

Each bus connects to only a few others, so $Y$ is *sparse*. The 1354-bus
PEGASE network in the case library has 1991 branches, so at most
$1354 + 2 \cdot 1991 = 5336$ of its $1354^2 \approx 1.8$ million entries are
nonzero: about 0.3 %. Power-flow solvers exploit this, which is why networks
of thousands of buses solve in milliseconds.

::::example[Assembling Y for a three-bus network]
The three-bus network `of_3bus_xfmr` from the case library has two lines, a
transformer and a shunt at bus 3 that draws 2 MW and delivers 10 Mvar at 1 pu. The base
is 100 MVA.

| Branch | $r$ (pu) | $x$ (pu) | $b$ (pu) | $\tau$ | $\theta_\text{sh}$ |
|:--|--:|--:|--:|--:|--:|
| Line 1–2 | 0.02 | 0.06 | 0.06 | 1 | 0° |
| Transformer 1–3 | 0.005 | 0.08 | 0 | 0.98 | -2° |
| Line 2–3 | 0.03 | 0.12 | 0.04 | 1 | 0° |

Find $Y_{12}$ and $Y_{22}$, and then $Y_{31}$ and $Y_{33}$.

:::solution
The series admittance of line 1–2 is

$$
y_{12} = \frac{1}{0.02 + j0.06} = \frac{0.02 - j0.06}{0.02^2 + 0.06^2} = 5 - j15\ \text{pu},
$$

so $Y_{12} = -y_{12} = -5 + j15$ pu. For line 2–3,
$y_{23} = 1/(0.03 + j0.12) = 1.961 - j7.843$ pu. Bus 2 connects to both lines
and has no shunt, so

$$
Y_{22} = (5 - j15) + j\tfrac{0.06}{2} + (1.961 - j7.843) + j\tfrac{0.04}{2}
= 6.961 - j22.793\ \text{pu}.
$$

The transformer has $y_{13} = 1/(0.005 + j0.08) = 0.778 - j12.451$ pu. Bus 1 is its from bus,
so $Y_{31}$ is the element $Y_{tf}$:

$$
Y_{31} = \frac{-y_{13}}{0.98\,e^{-j2°}} = -1.237 + j12.670\ \text{pu}.
$$

$Y_{13}$ has $e^{+j2°}$ instead and is $-0.350 + j12.725$ pu. At bus 3, the to end, the diagonal has the
series admittance without the ratio. The shunt is $(2 + j10)/100$ pu, because a capacitor
that delivers reactive power has a positive susceptance:

$$
Y_{33} = (0.778 - j12.451) + (1.961 - j7.843) + j\tfrac{0.04}{2} + (0.02 + j0.10)
= 2.759 - j20.174\ \text{pu}.
$$

At bus 1 the ratio does count: $Y_{11} = (5 - j15) + j0.03 + y_{13}/0.98^2 = 5.810 - j27.935$ pu.
Compare with the matrix in the figure below.
:::
::::

The figure below computes $Y$ for this network. Take a branch out of
service and watch the matrix change: two diagonal entries and one pair of
off-diagonal entries are affected, nothing else. The same network is solved
by the engine; its results are the subject of the next chapter. For the matrix of
other lines, with the terms of every element, use the
[Y-bus calculator](/engineer/y-bus).

::interactive[The bus admittance matrix of the three-bus network, recomputed as you edit it.]{component="power-flow" case="of_3bus_xfmr" show="ybus,results"}

## Self-test

::::quiz
A network without shunts, charging or transformers: what is the sum of each
row of $Y$?

- [x] Zero
- [ ] One
- [ ] The bus's injected current

:::answer
Zero. Each series admittance appears once with a plus sign on the diagonal
and once with a minus sign off the diagonal of the same row. Physically: if
all bus voltages are equal, no current flows.
:::
::::

::::quiz
Line 2–3 of the example is taken out of service. Which entries of $Y$
change?

- [ ] Every entry
- [ ] Only $Y_{23}$ and $Y_{32}$
- [x] $Y_{22}$, $Y_{33}$, $Y_{23}$ and $Y_{32}$

:::answer
A branch contributes only to the diagonal entries of its two buses and to the
two off-diagonal entries between them. This locality is what keeps $Y$
sparse, and it lets contingency analysis update the matrix cheaply.
:::
::::

::::quiz
Why is the shunt susceptance of a cable usually much larger than that of an
overhead line of the same length and voltage?

:::answer
In a cable the conductors are close to each other and to the earthed sheath,
separated only by a thin insulation layer with a permittivity several times
that of air, so its capacitance per kilometre is much larger. The charging
susceptance $b = \omega C$ grows with it.
:::
::::
