# Formula sheet

The formulas of this course and a few that belong with them, to keep next to an exercise. Printed, the menus are
left out. All quantities are in per unit unless a unit is given, angles are in radians, and the chapters explain where each formula comes from.

## Per unit

With $S_\text{base}$ in MVA (three-phase) and $V_\text{base}$ in kV (line to line), $Z_\text{base}$ is in Ω and $I_\text{base}$ in kA.
From [chapter 1](/learn/power-flow-fundamentals/per-unit).

| Quantity | Formula |
|:--|:--|
| Base impedance and admittance | ${Z_\text{base} = V_\text{base}^2 / S_\text{base}}$, ${Y_\text{base} = 1/Z_\text{base}}$ |
| Base current | $I_\text{base} = S_\text{base} / (\sqrt{3}\,V_\text{base})$ |
| To another base | $z_\text{new} = z_\text{old}\,\dfrac{S_\text{new}}{S_\text{old}} \left(\dfrac{V_\text{old}}{V_\text{new}}\right)^2$ |
| Impedance in Ω seen through a transformer | $Z' = Z\,(V_2/V_1)^2$ from side 1 to side 2 |

## Three phases

From [chapter 2](/learn/power-flow-fundamentals/three-phase).

| Quantity | Formula |
|:--|:--|
| Complex power | $S = V I^* = P + jQ$; an inductive load has $Q > 0$ |
| Balanced three-phase power | $S = 3\,V_\text{ph} I_L^*, \quad \lvert S\rvert = \sqrt{3}\,\lvert V_\text{LL}\rvert\,\lvert I_L\rvert$ |
| Line-to-line voltage | $V_{ab} = \sqrt{3}\,V_a\angle 30°$ |
| Power factor | $\cos\varphi = P/\lvert S\rvert, \quad Q = P\tan\varphi$ |
| Delta to star | $Z_Y = Z_\Delta/3$ |
| Losses of a line | $P_\text{loss} = 3R\lvert I_L\rvert^2$ in units, $r\lvert I\rvert^2$ in pu |
| Symmetrical components | $V_0 = \tfrac13(V_a + V_b + V_c), \quad V_1 = \tfrac13(V_a + aV_b + a^2V_c), \quad V_2 = \tfrac13(V_a + a^2V_b + aV_c)$ with $a = 1\angle 120°$ |

## Lines and transformers

A branch from bus $f$ to bus $t$ with $y_s = 1/(r + jx)$, charging $b$, ratio $\tau$ and angle $\theta_\text{sh}$ at bus $f$. A line has
$\tau = 1$ and $\theta_\text{sh} = 0$. From [chapter 3](/learn/power-flow-fundamentals/network-model).

$$
\begin{bmatrix} I_f \\ I_t \end{bmatrix} =
\begin{bmatrix} (y_s + jb/2)/\tau^2 & -y_s/(\tau e^{-j\theta_\text{sh}}) \\ -y_s/(\tau e^{j\theta_\text{sh}}) & y_s + jb/2 \end{bmatrix}
\begin{bmatrix} V_f \\ V_t \end{bmatrix}
$$

| Quantity | Formula |
|:--|:--|
| Flow into the branch, and its losses | $S_f = V_f I_f^*, \quad S_t = V_t I_t^*, \quad S_\text{loss} = S_f + S_t$ |
| Voltage drop, approximately | $\lvert V_f\rvert - \lvert V_t\rvert \approx (rP + xQ)/\lvert V_t\rvert$, with $P + jQ$ arriving at $t$ |
| Characteristic impedance | $Z_c = \sqrt{z'/y'}$, with $z'$ and $y'$ per km |
| Propagation constant | $\gamma = \sqrt{z'y'}$ |
| Exact pi model for a length $\ell$ | $z = Z_c\sinh\gamma\ell, \quad y/2 = \tanh(\gamma\ell/2)/Z_c$ |
| Natural load (surge impedance loading) | $P_n = V_\text{LL}^2/Z_c$ in MW, with kV and Ω, for a line without losses |

## The admittance matrix

$I = YV$, where $I$ is the current that generation and loads bring into the network.

- $Y_{ii}$: the sum of the admittances at bus $i$, with half the charging of its lines and with its shunts.
- $Y_{ik}$: minus the admittance between $i$ and $k$; zero without a branch.
- To leave out a bus $n$ without injection (Kron): $Y_{ik} \leftarrow Y_{ik} - Y_{in}Y_{nk}/Y_{nn}$.

## The power flow

$Y_{ik} = G_{ik} + jB_{ik}$ and $\theta_{ik} = \theta_i - \theta_k$. $P_i$ and $Q_i$ are generation minus load. From [chapter 4](/learn/power-flow-fundamentals/power-flow).

$$
\begin{aligned}
P_i &= \lvert V_i\rvert \sum_k \lvert V_k\rvert (G_{ik}\cos\theta_{ik} + B_{ik}\sin\theta_{ik}) \\
Q_i &= \lvert V_i\rvert \sum_k \lvert V_k\rvert (G_{ik}\sin\theta_{ik} - B_{ik}\cos\theta_{ik})
\end{aligned}
$$

| Bus | Given | Unknown | Equations |
|:--|:--|:--|:--|
| Slack | $\lvert V\rvert, \theta$ | $P, Q$ | none |
| PV | $P, \lvert V\rvert$ | $\theta, Q$ | $P$ |
| PQ | $P, Q$ | $\theta, \lvert V\rvert$ | $P$ and $Q$ |

**Newton-Raphson.** $J\,\Delta x = -F(x)$ and $x \leftarrow x + \Delta x$, with $F$ the computed minus the specified $P$ and $Q$, and

| Element | Off-diagonal, $k \ne i$ | Diagonal, $k = i$ |
|:--|:--|:--|
| $\partial P_i/\partial\theta_k$ | $\lvert V_i\rvert\lvert V_k\rvert(G_{ik}\sin\theta_{ik} - B_{ik}\cos\theta_{ik})$ | $-Q_i - B_{ii}\lvert V_i\rvert^2$ |
| $\partial P_i/\partial\lvert V_k\rvert$ | $\lvert V_i\rvert(G_{ik}\cos\theta_{ik} + B_{ik}\sin\theta_{ik})$ | $P_i/\lvert V_i\rvert + G_{ii}\lvert V_i\rvert$ |
| $\partial Q_i/\partial\theta_k$ | $-\lvert V_i\rvert\lvert V_k\rvert(G_{ik}\cos\theta_{ik} + B_{ik}\sin\theta_{ik})$ | $P_i - G_{ii}\lvert V_i\rvert^2$ |
| $\partial Q_i/\partial\lvert V_k\rvert$ | $\lvert V_i\rvert(G_{ik}\sin\theta_{ik} - B_{ik}\cos\theta_{ik})$ | $Q_i/\lvert V_i\rvert - B_{ii}\lvert V_i\rvert$ |

**Gauss-Seidel** ([worked out in a guide](/learn/guides/gauss-seidel-python)). For every PQ bus in turn, with the newest voltages:

$$
V_i \leftarrow \frac{1}{Y_{ii}} \left( \frac{P_i - jQ_i}{V_i^*} - \sum_{k \ne i} Y_{ik}V_k \right)
$$

**Fast decoupled** ([guide](/learn/guides/fast-decoupled-python)). $B'\Delta\theta = \Delta P/\lvert V\rvert$ and $B''\Delta\lvert V\rvert = \Delta Q/\lvert V\rvert$, with $\Delta P$ and $\Delta Q$ the
specified minus the computed values. $B''$ is $-\operatorname{Im} Y$ of the PQ buses, and $B'$ the same for all buses but the slack, without shunts, charging and
taps (often also without resistances).

## DC power flow and distribution factors

| Quantity | Formula |
|:--|:--|
| Flow of a branch | $P_{ik} = (\theta_i - \theta_k)/x_{ik}$ |
| Angles | $P = B'\theta$, without the slack bus; $B'_{ii} = \sum_k 1/x_{ik}$ and $B'_{ik} = -1/x_{ik}$ |
| PTDF | flow of branch $l$ for 1 MW that enters at bus $i$ and leaves at the slack bus |
| LODF, for the outage of $o$ from bus $m$ to bus $n$ | $\text{LODF}_{l,o} = \dfrac{\text{PTDF}_{l,m} - \text{PTDF}_{l,n}}{1 - (\text{PTDF}_{o,m} - \text{PTDF}_{o,n})}$ |
| Flow after the outage | $P_l^\text{after} = P_l + \text{LODF}_{l,o}P_o$ |

## A load behind a reactance

A source $E$, a reactance $x$ and a load $P + jQ$ at voltage $V$ that lags $E$ by $\delta$. From [chapter 5](/learn/power-flow-fundamentals/security).

| Quantity | Formula |
|:--|:--|
| Power that arrives | $P = \dfrac{EV}{x}\sin\delta, \quad Q = \dfrac{EV}{x}\cos\delta - \dfrac{V^2}{x}$ |
| Voltage (the plus sign is the normal state) | $V^2 = \dfrac{E^2}{2} - Qx \pm \sqrt{\dfrac{E^4}{4} - E^2Qx - P^2x^2}$ |
| Largest load at a power factor $\cos\varphi$ | $P_\text{max} = \dfrac{E^2}{2x}\left(\sqrt{1 + \tan^2\varphi} - \tan\varphi\right)$ |

## A year

$W$ is the energy of 8,760 hours. From [chapter 6](/learn/power-flow-fundamentals/year-of-operation).

| Quantity | Formula |
|:--|:--|
| Load factor and full-load hours | $\text{LF} = \bar P/P_\text{max}, \quad T = W/P_\text{max} = 8760\,\text{LF}$ |
| Loss factor | $\text{LsF} = \bar P_\text{loss}/P_\text{loss,max}$, with $\text{LF}^2 \le \text{LsF} \le \text{LF}$ |

## Check your answer

The calculators show the steps with your own numbers: [per unit](/engineer/per-unit), [Y-bus](/engineer/y-bus),
[load flow step by step](/engineer/newton-raphson), [PTDF and LODF](/engineer/ptdf-lodf) and [transmission lines](/engineer/transmission-line).

::tool[Load flow, step by step]{href="/engineer/newton-raphson"}
