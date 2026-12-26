# A 3-bus load flow problem, solved step by step

The classic exercise: three buses, one of each kind, and the question to do a few iterations of
Newton-Raphson or Gauss-Seidel by hand. This page solves one with every intermediate number, so that
you can see where your own calculation goes another way. The data are made up for this page. To check
the exercise of your own course, change the numbers in the browser or in the code.

## The problem

Three lines connect three buses in a ring. All values are in per unit on a base of 100 MVA.

| Bus | Kind | Known | Generation | Load |
|---|---|---|---|---|
| 1 | slack | $V_1 = 1.04$, $\delta_1 = 0$ | to be found | |
| 2 | PV | $V_2 = 1.02$ | $P = 0.8$ | |
| 3 | PQ | | | $P = 1.5$, $Q = 0.6$ |

| Line | $r$ | $x$ |
|---|---:|---:|
| 1 to 2 | 0.02 | 0.08 |
| 1 to 3 | 0.02 | 0.10 |
| 2 to 3 | 0.01 | 0.05 |

Find the voltages, the generation at bus 1 and the losses.

## In the browser

This link opens the network with its solution. Select a bus or line to change its values. *New* in the
workbench starts a network of your own, and *Copy link* puts it in a link for a classmate.

::tool[Open this 3-bus problem in the workbench]{href="/engineer/grid#network=tZJbbsIwEEW3Us13ivIoFc1WKhQZmBArfmE7Bgmx905sQlMJiaqif7bn-tw7Hp-h1VYyDzVog6oVw2mh0B-17SGDgNZxraDOM1BMIqmq183gXozVG4GSJBvmsJGBQV3kpKIiOqg_z8B3dJRBzxUtwAm27Sd5H6hUkDrIxgxRFlizw300okPJVSzki4-0Z6ckXBSXLKHLG9qEZ3Krb-7hKdw1QSxT2-76Lq3VMiK8nnchuELys1dOTpXTtF4RIq3pFjONZZ7ryDDdmM91vPW3PFTFhqWZqEGIDCidQxv4lgbo7YBjrz9iVL-JUfxbivJRimL2GMtnx6AB7VEhKbVNI6JPnICNPEbKYQTYadoOvdFc-euI87coIG4SJZtD_ATzk3v9R6dyclo9tCr_aEU9Cs12s_aqybRYzlzf8_uXXTcoP95eX74A"}

::tool[Do your own exercise with every step]{href="/engineer/newton-raphson"}

The rest of this page calculates the same with NumPy. That comes with the OpenFlux package, which checks the answer at the end.

## 1. The admittance matrix

A line between two buses adds its admittance $y = 1/(r + jx)$ to both diagonal elements, and $-y$ to the
two elements between them.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
```

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)
lines = [(1, 2, 0.02 + 0.08j), (1, 3, 0.02 + 0.10j), (2, 3, 0.01 + 0.05j)]

Y = np.zeros((3, 3), dtype=complex)
for a, b, z in lines:
    y = 1 / z
    Y[a - 1, a - 1] += y
    Y[b - 1, b - 1] += y
    Y[a - 1, b - 1] -= y
    Y[b - 1, a - 1] -= y
print(Y)
```

```text
[[ 4.8643-21.3801j -2.9412+11.7647j -1.9231 +9.6154j]
 [-2.9412+11.7647j  6.7873-30.9955j -3.8462+19.2308j]
 [-1.9231 +9.6154j -3.8462+19.2308j  5.7692-28.8462j]]
```

Without charging or shunts, every row adds up to zero. That is a quick check of a matrix made by hand.
The [Y-bus calculator](/engineer/y-bus) makes the matrix of your own lines, and shows what every element is made of.

## 2. What is known and what is not

The power into the network at a bus is generation minus load, so at bus 3 both are negative:

$$
P_2 = 0.8, \qquad P_3 = -1.5, \qquad Q_3 = -0.6 .
$$

These three equations have three unknowns: $\delta_2$, $\delta_3$ and $V_3$. $Q_2$ is not an equation,
because the generator at bus 2 gives whatever reactive power keeps its voltage at 1.02. Start with
$\delta_2 = \delta_3 = 0$ and $V_3 = 1$.

## 3. The first iteration

The calculated power is $S_i = V_i \sum_k Y_{ik}^* V_k^*$. What is missing from the known values is the
mismatch:

```python
V = np.array([1.04, 1.02, 1.0], dtype=complex)
known = np.array([0.8, -1.5, -0.6])               # P2, P3, Q3


def mismatch(V):
    S = V * np.conj(Y @ V)
    return known - np.array([S[1].real, S[2].real, S[2].imag])


print("P2, P3, Q3 missing:", mismatch(V))
```

```text
P2, P3, Q3 missing: [ 0.7815 -1.3462  0.1692]
```

The Jacobian has the derivatives of $P_2$, $P_3$ and $Q_3$ with respect to $\delta_2$, $\delta_3$ and
$V_3$. With $S = P + jQ$, both kinds of derivative are short in complex form:

$$
\frac{\partial S_i}{\partial \delta_k} = -j\,V_i\,Y_{ik}^*\,V_k^* \quad (i \neq k), \qquad
\frac{\partial S_i}{\partial \delta_i} = j\,\bigl(S_i - |V_i|^2\,Y_{ii}^*\bigr),
$$

$$
\frac{\partial S_i}{\partial |V_k|} = \frac{V_i\,Y_{ik}^*\,V_k^*}{|V_k|} \quad (i \neq k), \qquad
\frac{\partial S_i}{\partial |V_i|} = \frac{S_i}{|V_i|} + |V_i|\,Y_{ii}^* .
$$

```python
def jacobian(V):
    S = V * np.conj(Y @ V)
    part = np.outer(V, np.conj(V)) * np.conj(Y)   # V_i Y_ik* V_k*
    d_angle = -1j * part + 1j * np.diag(S)
    d_size = part / abs(V) + np.diag(S / abs(V))
    return np.array([
        [d_angle[1, 1].real, d_angle[1, 2].real, d_size[1, 2].real],
        [d_angle[2, 1].real, d_angle[2, 2].real, d_size[2, 2].real],
        [d_angle[2, 1].imag, d_angle[2, 2].imag, d_size[2, 2].imag],
    ])


J = jacobian(V)
step = np.linalg.solve(J, mismatch(V))
print(J)
print("change of d2, d3 in rad and V3 in pu:", step)
```

```text
[[ 32.0954 -19.6154  -3.9231]
 [-19.6154  29.6154   5.6154]
 [  3.9231  -5.9231  28.0769]]
change of d2, d3 in rad and V3 in pu: [-0.0058 -0.0486 -0.0034]
```

Add these to the start values. An angle comes out in radians: multiply by $180/\pi$ for degrees.

## 4. Until it converges

```python
V = np.array([1.04, 1.02, 1.0], dtype=complex)
print("iteration  d2 (deg)  d3 (deg)  V3 (pu)   largest mismatch")
for iteration in range(6):
    error = mismatch(V)
    print(f"{iteration:5d} {np.degrees(np.angle(V[1])):12.4f} {np.degrees(np.angle(V[2])):9.4f} "
          f"{abs(V[2]):9.5f} {abs(error).max():14.1e}")
    if abs(error).max() < 1e-8:
        break
    d2, d3, dv = np.linalg.solve(jacobian(V), error)
    V[1] *= np.exp(1j * d2)
    V[2] = (abs(V[2]) + dv) * np.exp(1j * (np.angle(V[2]) + d3))
```

```text
iteration  d2 (deg)  d3 (deg)  V3 (pu)   largest mismatch
    0       0.0000    0.0000   1.00000        1.3e+00
    1      -0.3322   -2.7872   0.99658        2.9e-02
    2      -0.3567   -2.8159   0.99549        3.4e-05
    3      -0.3567   -2.8159   0.99549        4.6e-11
```

After one iteration the voltage is within 0.002 pu of the answer. If your mismatch shrinks slowly instead of by
a square per iteration, an element of the Jacobian is wrong.

## 5. Generation, flows and losses

```python
S = V * np.conj(Y @ V)
print(f"bus 1 generates {S[0]:.4f} pu")
print(f"bus 2 generates {S[1].imag:.4f} pu of reactive power")
for a, b, z in lines:
    there = V[a - 1] * np.conj((V[a - 1] - V[b - 1]) / z)
    back = V[b - 1] * np.conj((V[b - 1] - V[a - 1]) / z)
    print(f"line {a}-{b}: {there:.4f} in at bus {a}, losses {(there + back).real:.4f}")
print(f"losses together {S.sum().real:.4f} pu")
```

```text
bus 1 generates 0.7194+0.5849j pu
bus 2 generates 0.1109 pu of reactive power
line 1-2: 0.1389+0.2255j in at bus 1, losses 0.0013
line 1-3: 0.5805+0.3594j in at bus 1, losses 0.0086
line 2-3: 0.9376+0.3313j in at bus 2, losses 0.0095
losses together 0.0194 pu
```

The active power balances: what buses 1 and 2 generate is the load of 1.5 plus the losses.

## Gauss-Seidel instead

Gauss-Seidel solves the equation of one bus at a time for its own voltage, always with the newest
values of the others. At the PV bus, first calculate the reactive power, and then keep only the angle of
the new voltage:

```python
V = np.array([1.04, 1.02, 1.0], dtype=complex)
for iteration in range(1, 101):
    before = V.copy()
    Q2 = (V[1] * np.conj(Y[1] @ V)).imag
    new = ((0.8 - 1j * Q2) / np.conj(V[1]) - Y[1, 0] * V[0] - Y[1, 2] * V[2]) / Y[1, 1]
    V[1] = 1.02 * new / abs(new)
    V[2] = ((-1.5 + 0.6j) / np.conj(V[2]) - Y[2, 0] * V[0] - Y[2, 1] * V[1]) / Y[2, 2]
    change = abs(V - before).max()
    if iteration <= 3 or change < 1e-8:
        print(f"{iteration:3d}: d2 = {np.degrees(np.angle(V[1])):.4f}, "
              f"d3 = {np.degrees(np.angle(V[2])):.4f}, V3 = {abs(V[2]):.5f}")
    if change < 1e-8:
        break
```

```text
  1: d2 = 1.3181, d3 = -1.7449, V3 = 0.99695
  2: d2 = 0.3501, d3 = -2.3619, V3 = 0.99602
  3: d2 = -0.0561, d3 = -2.6231, V3 = 0.99571
 19: d2 = -0.3567, d3 = -2.8159, V3 = 0.99549
```

It arrives at the same answer in many more, but simpler, steps. The number depends on the network and on
the tolerance: [Gauss-Seidel load flow in Python](/learn/guides/gauss-seidel-python) measures it on 5 to 118 buses.

## Check it with a program

```python
import openflux

net = openflux.Network.from_dict({
    "format": "openflux.network", "version": 0, "name": "3-bus problem", "base_mva": 100,
    "buses": [{"id": 1, "kind": "slack", "base_kv": 110}, {"id": 2, "kind": "pv", "base_kv": 110},
              {"id": 3, "kind": "pq", "base_kv": 110}],
    "branches": [{"from": a, "to": b, "r_pu": z.real, "x_pu": z.imag} for a, b, z in lines],
    "generators": [{"bus": 1, "p_mw": 0, "vm_setpoint_pu": 1.04}, {"bus": 2, "p_mw": 80, "vm_setpoint_pu": 1.02}],
    "loads": [{"bus": 3, "p_mw": 150, "q_mvar": 60}], "shunts": [],
})
result = openflux.solve(net)
print(result)
print(result.buses["vm_pu"].round(5), result.buses["va_deg"].round(4))
```

```text
3-bus problem: 3 buses, 3 branches, AC power flow, 3 iterations
load        150.0 MW
generation  151.9 MW, losses 1.9 MW
voltage     0.995 pu at bus 3 to 1.040 pu at bus 1
[1.04   1.02   0.9955] [ 0.     -0.3567 -2.8159]
```

Did you build your exercise in the workbench? Then you do not have to type it again. Paste what *Copy link*
gave you:

```text
net = openflux.load("https://openflux.eu/engineer/grid#network=...")
```

The network is read from the link itself. The other way around, `print(net.link())` gives a link that opens a
network from Python in the browser.

## If your answer is different

- **The sign of a load.** $P_3$ and $Q_3$ are negative in the equations.
- **Degrees and radians.** The Jacobian works in radians.
- **The off-diagonal elements of $Y$** are $-y$, not $y$, and the diagonal has the sum of all lines at the bus.
- **The base.** Loads in MW and Mvar must be divided by the base power, and impedances in ohm by the base
  impedance. The [per-unit calculator](/engineer/per-unit) does both.
- **Line charging.** If the exercise gives a susceptance $b$ of the whole line, half of it goes to each end.
- **A different first step, the same answer.** Books order the unknowns differently, or use
  $\Delta V / V$ as unknown. Compare the voltages after an iteration instead of the Jacobian.

Where the equations come from is in the lesson
[The power-flow problem](/learn/power-flow-fundamentals/power-flow), and a solver for networks of any size in
[Write a Newton-Raphson power flow in Python](/learn/guides/newton-raphson-python).
