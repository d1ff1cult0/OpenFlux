# The Y-bus matrix in Python: build it, change it, reduce it

The bus admittance matrix $Y$ ties the currents that enter a network to its voltages, $I = YV$. Every power flow starts with it. This
guide builds it from line data with a loop, and then as a sparse matrix in a few lines without one. It also takes a line out
without building the matrix again, removes buses with Kron reduction, and reads the Thévenin impedance of every bus.

## From line data, with a loop

```sh
pip install openflux-engine scipy --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
curl -O https://openflux.eu/cases/pglib_case118_ieee.m
```

Three buses and three lines, with the series impedance and the total charging of each line in per unit:

```python
import numpy as np

#         from  to   r     x     b
lines = [(0,    1,   0.02, 0.08, 0.0),
         (0,    2,   0.02, 0.10, 0.0),
         (1,    2,   0.01, 0.05, 0.0)]

def y_bus(buses, lines):
    Y = np.zeros((buses, buses), dtype=complex)
    for f, t, r, x, b in lines:
        y = 1 / complex(r, x)
        Y[f, f] += y + 0.5j * b
        Y[t, t] += y + 0.5j * b
        Y[f, t] -= y
        Y[t, f] -= y
    return Y

Y = y_bus(3, lines)
print(Y.round(3))
print("sum of each row:", abs(Y.sum(axis=1)).round(9))
```

```text
[[ 4.864-21.38j  -2.941+11.765j -1.923 +9.615j]
 [-2.941+11.765j  6.787-30.995j -3.846+19.231j]
 [-1.923 +9.615j -3.846+19.231j  5.769-28.846j]]
sum of each row: [0. 0. 0.]
```

A diagonal element is the sum of everything connected to the bus, and another element is *minus* the admittance between two buses.
Without charging and shunts each row adds up to zero, which is a quick check. The
[Y-bus calculator](/engineer/y-bus) shows the same matrix, and what each element is made of.

Use `+=` and `-=`, not `=`. With two parallel lines `Y[f, t] = -y` keeps only the last one, and nothing warns you.

## Real networks: taps, shunts and a sparse matrix

Transformers have a ratio $t$ at one end, complex if they shift the phase, and there are shunts. A matrix of thousands of buses is also almost
empty. SciPy adds up entries with the same position by itself, so the loop disappears:

```python
import openflux
from openflux.matrices import admittance
from scipy.sparse import csr_array

network = openflux.load("pglib_case118_ieee.m")
case = network.to_dict()
number = {bus["id"]: i for i, bus in enumerate(case["buses"])}
branches = [b for b in case["branches"] if b.get("in_service", True)]
column = lambda name, default: np.array([b.get(name, default) for b in branches], dtype=float)

f = np.array([number[b["from"]] for b in branches])
t = np.array([number[b["to"]] for b in branches])
y = 1 / (column("r_pu", 0) + 1j * column("x_pu", 0))
half = 0.5j * column("b_pu", 0)
tap = column("tap_ratio", 1) * np.exp(1j * np.radians(column("phase_shift_deg", 0)))

shunts = [s for s in case["shunts"] if s.get("in_service", True)]
at = np.array([number[s["bus"]] for s in shunts])
shunt = np.array([complex(s["g_mw"], s["b_mvar"]) for s in shunts]) / case["base_mva"]

n = len(number)
values = np.r_[(y + half) / abs(tap) ** 2, y + half, -y / tap.conj(), -y / tap, shunt]
rows, columns = np.r_[f, t, f, t, at], np.r_[f, t, t, f, at]
Y = csr_array((values, (rows, columns)), shape=(n, n))

print(f"{n} buses, {Y.nnz} of {n * n} elements are not zero ({100 * Y.nnz / n**2:.1f} %)")
print(f"largest difference with openflux.matrices: {abs(Y - admittance(network).bus).max():.0e}")
```

```text
118 buses, 476 of 13924 elements are not zero (3.4 %)
largest difference with openflux.matrices: 3e-14
```

The four kinds of entries are those of the [network model](/learn/power-flow-fundamentals/network-model). With a phase shift
$Y_{ft}$ and $Y_{tf}$ differ, and the matrix is no longer symmetric. If your matrix differs from that of a program, look at three
things first: the end at which the tap is, the sign of the phase shift, and whether `b` is the charging of the whole line or of one half.
What each of those mistakes does, and a test that finds them, is in
[Transformer tap ratio and phase shift in the Y-bus](/learn/guides/transformer-tap-y-bus).

## Take a line out without starting again

An outage changes only four elements. For one branch, subtract what it added:

```python
def without(Y, k):
    change = csr_array((-values.reshape(-1)[[k, len(f) + k, 2 * len(f) + k, 3 * len(f) + k]],
                        ([f[k], t[k], f[k], t[k]], [f[k], t[k], t[k], f[k]])), shape=Y.shape)
    return Y + change

k = 7
case["branches"][k]["in_service"] = False
again = admittance(openflux.Network.from_dict(case)).bus
case["branches"][k]["in_service"] = True
print(f"branch {branches[k]['from']}-{branches[k]['to']} out, difference with a new matrix: {abs(without(Y, k) - again).max():.0e}")
```

```text
branch 8-5 out, difference with a new matrix: 3e-14
```

That is what an [N-1 analysis](/learn/guides/n-1-python) does for every branch. A bus that loses its last branch keeps a row of zeros, or only
its shunt: the power flow then has a singular matrix, so look for islands first.

## Kron reduction: remove buses

A bus without load or generation has no current of its own. Split $I = YV$ into the buses to keep ($k$) and the buses to
eliminate ($e$). With $I_e = 0$ the second row gives $V_e = -Y_{ee}^{-1} Y_{ek} V_k$, and what remains is

$$
Y_\text{reduced} = Y_{kk} - Y_{ke} Y_{ee}^{-1} Y_{ek}.
$$

```python
def kron(Y, keep):
    out = np.setdiff1d(np.arange(len(Y)), keep)
    return Y[np.ix_(keep, keep)] - Y[np.ix_(keep, out)] @ np.linalg.solve(Y[np.ix_(out, out)], Y[np.ix_(out, keep)])

busy = {l["bus"] for l in case["loads"]} | {g["bus"] for g in case["generators"]}
keep = np.array([i for bus, i in number.items() if bus in busy])
small = kron(Y.toarray(), keep)

buses = openflux.solve(network).buses
V = buses["vm_pu"] * np.exp(1j * np.radians(buses["va_deg"]))
print(f"{n} buses reduced to {len(keep)}")
print(f"currents at those buses: largest difference {abs(small @ V[keep] - (Y @ V)[keep]).max():.0e} pu")
print(f"not zero: {100 * Y.nnz / n**2:.1f} % before, {100 * (abs(small) > 1e-9).mean():.1f} % after")
```

```text
118 buses reduced to 108
currents at those buses: largest difference 3e-11 pu
not zero: 3.4 % before, 4.4 % after
```

The reduced network is exact here, because the buses that disappeared had no load and no generation. A load can only be eliminated as
a constant impedance, on the diagonal of $Y$ first, and the result then holds for the voltage at which that impedance was computed. A reduced
matrix is smaller but fuller, so for a power flow it is seldom faster.

## The inverse: Z-bus and the Thévenin impedance

The diagonal of $Z = Y^{-1}$ is the impedance of the network seen from each bus: how much the voltage there moves when a current is drawn. Without a
connection to earth $Y$ has no inverse, as the rows add up to zero. Here the slack bus is held at its voltage, so its row
and column go:

```python
slack = next(i for i, bus in enumerate(case["buses"]) if bus["kind"] == "slack")
others = np.setdiff1d(np.arange(n), slack)
Z = np.linalg.inv(Y.toarray()[np.ix_(others, others)])
strength = abs(np.diag(Z))
ids = [bus["id"] for bus in case["buses"]]
for i in np.argsort(strength)[[0, 1, -2, -1]]:
    print(f"bus {ids[others[i]]:3}: {strength[i]:.3f} pu")
```

```text
bus  68: 0.031 pu
bus 116: 0.035 pu
bus  87: 0.526 pu
bus 117: 0.536 pu
```

A low value is a strong bus, close to the source. This is not a fault level: the network here has one source without impedance, and a
[short-circuit calculation](/learn/guides/short-circuit-python) also needs the impedance of every machine. For large
networks do not invert the matrix. It is full, while the factors of $Y$ stay sparse: use `scipy.sparse.linalg.splu` and solve
for the columns you need.

## What to do with it

- [Newton-Raphson](/learn/guides/newton-raphson-python) and [Gauss-Seidel](/learn/guides/gauss-seidel-python) in Python both start from this matrix.
- [A 3-bus load flow by hand](/learn/guides/three-bus-load-flow) uses the small matrix at the top of this page.
- `openflux.matrices.admittance(network)` returns the matrix as `bus`, with `from_end` and `to_end`, which give the current at both ends of every branch.

::tool[Make the Y-bus of your own lines and see what each element is]{href="/engineer/y-bus"}
