# Backward/forward sweep load flow in Python (33-bus feeder)

A distribution feeder is usually operated as a tree: every load has one path to the substation. A load flow then needs
no admittance matrix and no Jacobian. Add up the currents from the ends to the substation, take off the voltage drops on the
way back, and repeat. This guide writes that in a few lines, checks it on the 33-bus feeder of Baran and Wu, solves
a year of hours with one matrix, and looks at where the method stops working.

## The data

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.21.0
curl -O https://raw.githubusercontent.com/MATPOWER/matpower/master/data/case33bw.m
```

OpenFlux reads the file, which [converts its own units at the end](/learn/guides/matpower-without-matlab), and is the program
to compare with. The method itself uses only NumPy.

```python
import numpy as np
import openflux

network = openflux.load("case33bw.m")
case = network.to_dict()
number = {bus["id"]: i for i, bus in enumerate(case["buses"])}
n = len(number)
S = np.zeros(n, dtype=complex)                          # load of every bus, per unit
for load in case["loads"]:
    S[number[load["bus"]]] += complex(load["p_mw"], load["q_mvar"]) / case["base_mva"]
lines = [b for b in case["branches"] if b.get("in_service", True)]
print(f"{n} buses, {len(lines)} lines in service, {S.sum() * case['base_mva']:.3f} MVA")
```

```text
33 buses, 32 lines in service, 3.715+2.300j MVA
```

With 32 lines for 33 buses it is a tree. The five tie lines in the file are open.

## 1. Order the buses

Walk from the substation outwards, and note for every bus its *parent*, the next bus towards the substation, and the
impedance of the line between them:

```python
parent, z = {0: None}, np.zeros(n, dtype=complex)
order = [0]
for bus in order:                                       # the list grows while it is read
    for line in lines:
        a, b = number[line["from"]], number[line["to"]]
        for near, far in ((a, b), (b, a)):
            if near == bus and far not in parent:
                parent[far] = near
                z[far] = complex(line["r_pu"], line["x_pu"])
                order.append(far)
assert len(order) == n and len(lines) == n - 1, "not a tree"
```

In `order` every bus comes after its parent. Forwards is away from the substation, backwards is towards it.

## 2. Sweep

- **Backward**: a load draws the current $I_i = (S_i / V_i)^*$. The current in the line to bus $i$ is that of its own load plus
  those of all lines behind it.
- **Forward**: $V_i = V_\text{parent} - z_i I_i$, starting from the known voltage of the substation.

```python
def sweep(S, tolerance=1e-8, most=1000):
    V = np.ones(n, dtype=complex)                       # 1 pu everywhere, also at the substation
    for count in range(1, most + 1):
        I = np.conj(S / V)
        for bus in reversed(order[1:]):
            I[parent[bus]] += I[bus]
        before = V.copy()
        for bus in order[1:]:
            V[bus] = V[parent[bus]] - z[bus] * I[bus]
        if abs(V - before).max() < tolerance:
            return V, I, count
    return None, None, most

V, I, count = sweep(S)
result = openflux.solve(network)
losses = (z.real * abs(I) ** 2)[1:].sum() * case["base_mva"] * 1000
print(f"{count} sweeps")
print(f"lowest voltage {abs(V).min():.4f} pu at bus {case['buses'][abs(V).argmin()]['id']}, losses {losses:.2f} kW")
print(f"largest difference with Newton-Raphson: {abs(abs(V) - result.buses['vm_pu']).max():.0e} pu")
```

```text
8 sweeps
lowest voltage 0.9131 pu at bus 18, losses 202.68 kW
largest difference with Newton-Raphson: 2e-09 pu
```

These are the 0.9131 pu at bus 18 and the 202.7 kW that papers on this feeder start from.

## 3. The same in one matrix

Both sweeps are linear in the currents, so together they are one matrix. Let $D_{ji} = 1$ if the line to bus $j$ is on the path from
the substation to bus $i$. Then $D I$ has the current of every line, and

$$
V = 1 - \underbrace{D^\top \mathrm{diag}(z)\, D}_{M} \left(\frac{S}{V}\right)^*.
$$

Element $M_{ij}$ is the impedance that the paths to bus $i$ and bus $j$ share.

```python
D = np.zeros((n, n))
for bus in order[1:]:
    step = bus
    while step:                                         # up to the substation, which is number 0
        D[step, bus] = 1
        step = parent[step]
M = D.T @ (z[:, None] * D)
```

A column of loads can now be a table: one column for every hour. Take a made-up year in which the load moves between 10 % and
110 % of the values in the file:

```python
hours = np.arange(8784)
level = 0.6 + 0.25 * np.cos(2 * np.pi * (hours - 450) / 8784) + 0.25 * np.cos(2 * np.pi * (hours % 24 - 19) / 24)
year = S[:, None] * level

V = np.ones(year.shape, dtype=complex)
for count in range(1, 100):
    before, V = V, 1 - M @ np.conj(year / V)
    if abs(V - before).max() < 1e-8:
        break
print(f"{V.shape[1]:,} hours in {count} iterations")
print(f"hours with a voltage below 0.95 pu: {(abs(V) < 0.95).any(axis=0).sum():,}")
```

```text
8,784 hours in 8 iterations
hours with a voltage below 0.95 pu: 4,517
```

The loop takes less than a tenth of a second on a computer with six cores. The same hours in OpenFlux, with a full Newton-Raphson for each:

```python
p = np.array([load["p_mw"] for load in case["loads"]]) * level[:, None]
q = np.array([load["q_mvar"] for load in case["loads"]]) * level[:, None]
check = openflux.solve_scenarios(network, load_p_mw=p, load_q_mvar=q)
print(f"largest difference {abs(abs(V.T) - check.vm_pu).max():.0e} pu")
```

```text
largest difference 4e-09 pu
```

## 4. Where it stops

The further a feeder is loaded, the more sweeps it takes. A continuation power flow finds the true limit to compare with:

```python
limit = 1 + openflux.maximum_loading(network).lambda_max
print(f"the feeder can carry {limit:.3f} times its load")
for times in (1, 2, 3, 3.5, 3.6, 3.62, 3.63):
    V, _, count = sweep(times * S)
    print(f"{times:5.2f} x load: " + ("no solution" if V is None else f"{count:3d} sweeps, lowest voltage {abs(V).min():.3f} pu"))
```

```text
the feeder can carry 3.622 times its load
 1.00 x load:   8 sweeps, lowest voltage 0.913 pu
 2.00 x load:  11 sweeps, lowest voltage 0.808 pu
 3.00 x load:  19 sweeps, lowest voltage 0.660 pu
 3.50 x load:  41 sweeps, lowest voltage 0.527 pu
 3.60 x load:  87 sweeps, lowest voltage 0.467 pu
 3.62 x load: 231 sweeps, lowest voltage 0.436 pu
 3.63 x load: no solution
```

On this feeder the sweep works up to the limit itself; it only becomes slow. So if it does not converge here, there is no solution, and more
iterations do not help.

What it cannot do:

- **Loops.** With a tie line closed a bus has two paths, and there is no order to sweep in. There are extensions that
  cut the loop open and correct for it, but Newton-Raphson simply does not care.
- **Generators that hold a voltage.** The method knows only loads. Solar panels with a fixed power are negative loads, and fit
  without a change.
- **Transformers with taps, and line charging**, need extra terms in both sweeps.

## Which method when

| | Gauss-Seidel | Backward/forward sweep | Newton-Raphson |
|:--|:--|:--|:--|
| Network | any | a tree | any |
| Iterations, measured in the guides | 39 to 2,573 for 5 to 118 buses, without acceleration | 8 at normal load, 41 near the limit | 3 or 4 |
| To program | short | shortest | needs the Jacobian |
| Guide | [Gauss-Seidel](/learn/guides/gauss-seidel-python) | this page | [Newton-Raphson](/learn/guides/newton-raphson-python) |

For one feeder and many hours, the matrix form above is hard to beat. For closing and opening switches, start from
[all 50,751 radial layouts of this network](/learn/guides/feeder-reconfiguration), and for a generator on it from
[the best place and size](/learn/guides/distributed-generation-33-bus).

::tool[Build your own feeder and solve it in the browser]{href="/engineer/grid"}
