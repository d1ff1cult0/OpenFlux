# DC optimal power flow and locational marginal prices in Python

Which power plants should run when some lines are full, and what does electricity cost at each bus then? This is a linear program of a few lines with SciPy. This guide solves it for the
PJM 5-bus system and for a network with 118 buses, takes the prices from the solution, checks the cost against a published value, and sees what the result is worth in an AC power flow. Without line limits it is an [economic dispatch](/learn/guides/economic-dispatch-python). To
play with a small network first, use the [calculator for locational prices](/engineer/locational-prices).

```sh
pip install openflux-engine scipy --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.23.0
```

## The linear program

The network and costs are the PJM 5-bus system in the version of Li and Bo, *Small Test Systems for Power System Economic Studies* (2010):

```python
import numpy as np
from scipy.optimize import linprog

#                  from to  x       limit in MW
lines = np.array([(1, 2, 0.0281, 400),
                  (1, 4, 0.0304, np.inf),
                  (1, 5, 0.0064, np.inf),
                  (2, 3, 0.0108, np.inf),
                  (3, 4, 0.0297, np.inf),
                  (4, 5, 0.0297, 240)])
#                  bus cost  largest output
units = np.array([(1, 14, 40), (1, 15, 170), (3, 30, 520), (4, 40, 200), (5, 10, 600)])
demand = np.array([0, 300, 300, 400, 0])
```

The linear power flow makes every flow a weighted sum of what enters at the buses. The weights are the power transfer distribution factors (PTDF):

```python
def ptdf(start, end, b, n):
    """Flow on every line per MW that enters at a bus and leaves at the first bus."""
    A = np.zeros((len(b), n))
    A[np.arange(len(b)), start] = 1
    A[np.arange(len(b)), end] = -1
    flows = b[:, None] * A
    H = np.zeros((len(b), n))
    H[:, 1:] = flows[:, 1:] @ np.linalg.inv((A.T @ flows)[1:, 1:])
    return H

H = ptdf(lines[:, 0].astype(int) - 1, lines[:, 1].astype(int) - 1, 1 / lines[:, 2], 5)
print(H.round(3))
```

```text
[[ 0.    -0.67  -0.543 -0.194 -0.034]
 [ 0.    -0.179 -0.248 -0.438 -0.078]
 [ 0.    -0.151 -0.209 -0.368 -0.888]
 [ 0.     0.33  -0.543 -0.194 -0.034]
 [ 0.     0.33   0.457 -0.194 -0.034]
 [ 0.     0.151  0.209  0.368 -0.112]]
```

Now the program: the cheapest output of the units that adds up to the demand, with every flow between its limits in both directions.

```python
def dc_opf(H, limit, at, cost, largest, demand, smallest=0):
    base = H @ demand
    kept = np.isfinite(limit)
    G, up, down = H[kept][:, at], (limit + base)[kept], (limit - base)[kept]
    r = linprog(cost, A_ub=np.vstack([G, -G]), b_ub=np.r_[up, down],
                A_eq=np.ones((1, len(at))), b_eq=[demand.sum()],
                bounds=np.c_[np.broadcast_to(smallest, len(at)), largest])
    if r.status != 0:
        raise ValueError(r.message)
    shadow = np.zeros(len(H))
    shadow[kept] = np.subtract(*np.split(r.ineqlin.marginals, 2))
    price = r.eqlin.marginals[0] + shadow @ H
    return r.x, H[:, at] @ r.x - base, price, shadow, r.fun

at = units[:, 0].astype(int) - 1
output, flow, price, shadow, cost = dc_opf(H, lines[:, 3], at, units[:, 1], units[:, 2], demand)
print("output ", output.round(1))
print("flow   ", flow.round(1))
print("price  ", price.round(2))
print("cost   ", round(cost, 1), "per hour")
```

```text
output  [ 40.  170.  323.5   0.  466.5]
flow    [ 249.7  186.8 -226.5  -50.3  -26.8 -240. ]
price   [16.98 26.38 30.   39.94 10.  ]
cost    17479.9 per hour
```

The price at bus 4 is almost that of the dearest unit, which is not even running, and at bus 5 it is 10. Line 4-5 carries its 240 MW, so the cheap plant at bus 5 cannot send more.

## What the price means

The solver returns the prices without extra work. `marginals` are the changes of the cost per unit of each right-hand side: one for the balance, and one for every limit. A MWh more at bus *i*
counts in the balance, and in every flow with its PTDF. So `price` is one line of code, and it can be checked by asking for that MWh:

```python
for bus in range(5):
    more = demand + np.eye(5)[bus]
    x, *_, c = dc_opf(H, lines[:, 3], at, units[:, 1], units[:, 2], more)
    print(f"bus {bus + 1}: {c - cost:6.2f}   units change by", (x - output).round(3) + 0.0)
```

```text
bus 1:  16.98   units change by [0.    0.    0.349 0.    0.651]
bus 2:  26.38   units change by [0.    0.    0.819 0.    0.181]
bus 3:  30.00   units change by [0. 0. 1. 0. 0.]
bus 4:  39.94   units change by [ 0.     0.     1.497  0.    -0.497]
bus 5:  10.00   units change by [0. 0. 0. 0. 1.]
```

At bus 4 the unit at bus 3 makes 1.5 MW more and the one at bus 5 half a MW less, because that keeps line 4-5 at its limit: 1.497 × 30 − 0.497 × 10 = 39.94.

The loads pay more than the units receive. The rest is the congestion rent, and it is equal to the shadow prices of the full lines times their limits:

```python
paid, received = demand @ price, output @ price[at]
print(f"loads pay {paid:.0f}, units receive {received:.0f}, rent {paid - received:.0f}")
print(f"shadow price times limit: {abs(shadow[5]) * 240:.0f}")
```

```text
loads pay 32892, units receive 17935, rent 14957
shadow price times limit: 14957
```

## Prices against demand

With less demand no line is full and there is one price. The prices part at the step where line 4-5 fills up:

```python
def prices(total):
    return dc_opf(H, lines[:, 3], at, units[:, 1], units[:, 2], demand * total / 1000)[2]

print("demand    bus 1   bus 2   bus 3   bus 4   bus 5")
for total in (500, 620, 660, 700, 800, 1000):
    print(f"{total:4} MW", *(f"{p:7.2f}" for p in prices(total)))
```

```text
demand    bus 1   bus 2   bus 3   bus 4   bus 5
 500 MW   10.00   10.00   10.00   10.00   10.00
 620 MW   14.00   14.00   14.00   14.00   14.00
 660 MW   15.00   15.00   15.00   15.00   15.00
 700 MW   15.00   21.74   24.33   31.46   10.00
 800 MW   16.98   26.38   30.00   39.94   10.00
1000 MW   16.98   26.38   30.00   39.94   10.00
```

![Price at each of the five buses against the total demand from 400 to 1150 MW. The five are equal at 10 up to 600 MW, then 14 or 15 until line 4-5 is full, and different from there.](lmp-5bus.svg "Prices of the PJM 5-bus system against demand. Computed with the code of this guide.")

The prices move in steps, because the costs are constant per unit. Every step is a unit or a line that reaches a limit. Between 676 and 677 MW the price at bus 4 doubles, and the one at bus 5 goes down.

## A network with 118 buses

[PGLib-OPF](https://github.com/power-grid-lib/pglib-opf) has test networks with costs and limits, and publishes the cost of the best DC solution. That is a check that this code has not seen:

```python
import re
import urllib.request

url = "https://raw.githubusercontent.com/power-grid-lib/pglib-opf/v23.07/pglib_opf_case118_ieee.m"
file, _ = urllib.request.urlretrieve(url, "pglib_opf_case118_ieee.m")
text = open(file).read()

def table(name):
    rows = re.search(rf"mpc\.{name} = \[(.*?)\];", text, re.S)[1].strip().splitlines()
    return np.array([[float(x) for x in row.split(";")[0].split()] for row in rows])

bus, gen, branch, gencost = map(table, ("bus", "gen", "branch", "gencost"))
place = {number: i for i, number in enumerate(bus[:, 0])}
start, end, where = ([place[b] for b in column] for column in (branch[:, 0], branch[:, 1], gen[:, 0]))
r, x, limit = branch[:, 2], branch[:, 3], branch[:, 5]
load = bus[:, 2]

def solve_118(b, losses=0):
    demand = load * (1 + losses / load.sum())
    return dc_opf(ptdf(start, end, b, len(bus)), limit, where, gencost[:, 5], gen[:, 8], demand, gen[:, 9])

for name, b in {"1/x": 1 / x, "x/(r² + x²)": x / (r**2 + x**2)}.items():
    output, flow, price, shadow, cost = solve_118(b)
    print(f"{name:12} cost {cost:9.1f}   prices {price.min():.2f} to {price.max():.2f}   full lines {np.sum(abs(shadow) > 1e-6)}")
```

```text
1/x          cost   93152.4   prices 25.76 to 28.65   full lines 2
x/(r² + x²)  cost   93100.7   prices 24.61 to 28.65   full lines 3
```

The published value is 9.3101e+04 ([BASELINE.md](https://github.com/power-grid-lib/pglib-opf/blob/master/BASELINE.md)). The second row is equal to it: it uses the imaginary part of the
series admittance, *x*/(*r*² + *x*²), and leaves the tap ratios out. The textbook has 1/*x*, and MATPOWER also divides by the tap ratio. All are called DC power flow, and here they differ by less than 0.1 %. When
your cost is not exactly that of a paper, look here first.

## Does the AC network agree?

The linear program knows no losses, no reactive power and no voltage. An AC power flow with the same dispatch shows what that hides:

```python
import openflux

document = openflux.load(file).to_dict()

def ac_check(output, flow):
    units = [g | {"p_mw": p} for g, p in zip(document["generators"], output)]
    result = openflux.solve(openflux.Network.from_dict(document | {"generators": units}))
    assert result.converged
    loading = np.nan_to_num(result.branches["loading_percent"])
    losses = result.branches["p_from_mw"].sum() + result.branches["p_to_mw"].sum()
    print(f"losses {losses:.0f} MW on {load.sum():.0f} MW of demand")
    for k in np.argsort(-loading)[:4]:
        name = f"{branch[k, 0]:.0f}-{branch[k, 1]:.0f}"
        print(f"line {name:8} {loading[k]:5.1f} %, in the linear program {100 * abs(flow[k]) / limit[k]:5.1f} %")
    return losses

losses = ac_check(output, flow)
```

```text
losses 187 MW on 4242 MW of demand
line 49-69    118.2 %, in the linear program 100.0 %
line 100-103  110.7 %, in the linear program 100.0 %
line 47-69    109.9 %, in the linear program  94.1 %
line 89-92    100.3 %, in the linear program 100.0 %
```

Lines are overloaded, by up to 18 %. The losses are the main reason: the program did not plan them, so the slack generator at bus 69 makes them all, and its power leaves over lines 49-69 and 47-69.
The usual repair is to add the losses to the demand and solve again:

```python
b = x / (r**2 + x**2)
output, flow, price, shadow, cost = solve_118(b, losses)
ac_check(output, flow)
print(f"cost {cost:.0f}")
```

```text
losses 177 MW on 4242 MW of demand
line 100-103  105.5 %, in the linear program 100.0 %
line 89-92    100.4 %, in the linear program  99.3 %
line 49-69    100.3 %, in the linear program 100.0 %
line 47-69     94.5 %, in the linear program  94.5 %
cost 98327
```

What is left are errors of a few percent of the limits, and the cost now has the losses in it. PGLib's best AC solution costs 97,214, and [one function in Python](/learn/guides/ac-opf-python) finds it too. It is cheaper because it also counts
losses when it chooses *where* to produce, which spreading them over the loads does not. So check the result of a linear program with an AC power flow before you rely on it.

## How far to trust it

- The prices contain no losses. Markets with a price per bus add a loss component to it.
- Costs are constant per unit here. With quadratic costs it is a quadratic program, which `linprog` does not solve; [cvxpy](https://www.cvxpy.org) does, and gives the same shadow prices.
- At a step the price is not unique: a MWh more costs something else than a MWh less saves. A solver returns one of the two, or something between them.
- No outage is considered. A real market keeps every line within its limit after the loss of any other as well, which adds rows with [LODF](/engineer/ptdf-lodf) to the same program.
- Units are on or off in reality, with a smallest output and a cost to start. That is unit commitment, and needs whole numbers.

For studies, use [PyPSA](https://pypsa.org), [pandapower](https://www.pandapower.org) or PowerModels.jl, which have this and the AC version.

## Next

- Smaller examples to move with a slider: [the calculator for locational prices](/engineer/locational-prices).
- The same with losses, reactive power and voltage limits: [AC optimal power flow in Python](/learn/guides/ac-opf-python).
- The same for a whole day, with a battery: [storage in optimal power flow](/learn/guides/battery-opf-python).
- What a grid operator does when the market ignored the lines: [redispatch in Python](/learn/guides/redispatch-python).
- To practise with new numbers: [problems on prices with a full line](/learn/practice/congestion).

::tool[Move the demand and watch the prices part]{href="/engineer/locational-prices"}
