# AC optimal power flow in Python with CasADi and IPOPT

What is the cheapest way to run a network when losses, reactive power and voltage limits count? That is the AC optimal power flow: the [DC version](/learn/guides/dc-opf-python) with the real
power flow equations in it. This guide writes it in one function, finds the costs that PGLib-OPF publishes for five networks, checks the answer with a separate power flow program, and looks at how
sure you can be that nothing cheaper exists.

```sh
pip install casadi openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
```

[CasADi](https://web.casadi.org) works out the derivatives and brings the solver [IPOPT](https://coin-or.github.io/Ipopt/) with it, so there is nothing else to install.

## Read a network with costs

[PGLib-OPF](https://github.com/power-grid-lib/pglib-opf) has test networks with costs and limits in the format of MATPOWER. A few lines read the four tables:

```python
import re
import urllib.request
import casadi as ca
import numpy as np

def read(name):
    url = f"https://raw.githubusercontent.com/power-grid-lib/pglib-opf/v23.07/pglib_opf_{name}.m"
    file, _ = urllib.request.urlretrieve(url, f"pglib_opf_{name}.m")
    text = open(file).read()

    def table(part):
        rows = re.search(rf"mpc\.{part} = \[(.*?)\];", text, re.S)[1].strip().splitlines()
        return np.array([[float(x) for x in row.split(";")[0].split()] for row in rows])

    bus, gen, branch, cost = map(table, ("bus", "gen", "branch", "gencost"))
    on = gen[:, 7] > 0
    base = float(re.search(r"baseMVA = ([\d.]+)", text)[1])
    return bus, gen[on], branch[branch[:, 10] > 0], cost[on], base
```

## The model

The solver chooses the voltage *v* and angle *θ* of every bus, and the output *P* and *Q* of every generator. For a line from bus 1 to bus 2, three products of the voltages are enough:

- *W* = *v*² at each end,
- *c* = *v*₁ *v*₂ cos(*θ*₁ − *θ*₂),
- *s* = *v*₁ *v*₂ sin(*θ*₁ − *θ*₂).

Every flow is a weighted sum of those three. The weights come from the admittance of the line, as in the [Y-bus](/learn/guides/y-bus-python). That leaves all the difficulty in the
products, and pays off at the end of this guide, where `relax=True` replaces them.

```python
def flow(own, other, W, c, s):
    """Active and reactive power that enters a line at one end."""
    return own.real * W + other.real * c + other.imag * s, -own.imag * W + other.real * s - other.imag * c

def opf(case, relax=False, seed=None):
    bus, gen, branch, cost, base = case
    n, m, k = len(bus), len(branch), len(gen)
    place = {number: i for i, number in enumerate(bus[:, 0])}
    start, end, at = ([place[b] for b in column] for column in (branch[:, 0], branch[:, 1], gen[:, 0]))
    r, x, charging, rating, ratio, shift, low, high = branch[:, [2, 3, 4, 5, 8, 9, 11, 12]].T
    smallest, largest = bus[:, 12], bus[:, 11]
    low, high, rating = np.radians(low), np.radians(high), rating / base

    o = ca.Opti()
    P, Q = o.variable(k), o.variable(k)
    if relax:
        W, c, s = o.variable(n), o.variable(m), o.variable(m)
        o.subject_to(c**2 + s**2 <= W[start] * W[end])
        o.subject_to(o.bounded(smallest**2, W, largest**2))
        o.subject_to(c >= 0)
        o.subject_to(np.tan(low) * c <= s)
        o.subject_to(s <= np.tan(high) * c)
        o.set_initial(W, 1)
        o.set_initial(c, 0.99)
    else:
        v, angle = o.variable(n), o.variable(n)
        across = angle[start] - angle[end]
        W, c, s = v**2, v[start] * v[end] * ca.cos(across), v[start] * v[end] * ca.sin(across)
        o.subject_to(o.bounded(smallest, v, largest))
        o.subject_to(o.bounded(low, across, high))
        o.subject_to(angle[int(np.argmax(bus[:, 1] == 3))] == 0)
        o.set_initial(v, 1)
        if seed is not None:
            random = np.random.default_rng(seed)
            o.set_initial(v, random.uniform(smallest, largest))
            o.set_initial(angle, random.uniform(-1.5, 1.5, n))

    y, half = 1 / (r + 1j * x), 0.5j * charging
    tap = np.where(ratio == 0, 1, ratio) * np.exp(1j * np.radians(shift))
    P1, Q1 = flow((y + half) / abs(tap) ** 2, -y / tap.conj(), W[start], c, s)
    P2, Q2 = flow(y + half, -y / tap, W[end], c, -s)

    def per_bus(where, values):
        return ca.sparsify(ca.DM(np.equal.outer(np.arange(n), where) * 1.0)) @ values

    active = base * (per_bus(at, P) - per_bus(start, P1) - per_bus(end, P2)) - bus[:, 4] * W == bus[:, 2]
    reactive = base * (per_bus(at, Q) - per_bus(start, Q1) - per_bus(end, Q2)) + bus[:, 5] * W == bus[:, 3]
    o.subject_to(active)
    o.subject_to(reactive)
    o.subject_to(o.bounded(gen[:, 9] / base, P, gen[:, 8] / base))
    o.subject_to(o.bounded(gen[:, 4] / base, Q, gen[:, 3] / base))
    o.subject_to(P1**2 + Q1**2 <= rating**2)
    o.subject_to(P2**2 + Q2**2 <= rating**2)
    o.set_initial(P, (gen[:, 8] + gen[:, 9]) / 2 / base)

    total = ca.sum1(cost[:, 4] * (base * P) ** 2 + cost[:, 5] * base * P + cost[:, 6])
    o.minimize(total)
    o.solver("ipopt", {"print_time": False}, {"print_level": 0, "sb": "yes", "max_iter": 300})
    try:
        value = o.solve().value
    except RuntimeError:  # no solution found
        return None
    loading = value(ca.sqrt(ca.fmax(P1**2 + Q1**2, P2**2 + Q2**2))) / rating
    return {"cost": float(value(total)), "price": -value(o.dual(active)), "P": value(P) * base,
            "Q": value(Q) * base, "v": value(W) ** 0.5, "loading": loading}
```

The two balances say that what generators make, minus what leaves over the lines and through the shunts, is the demand. The rest are limits: voltage, angle across a line, generator output, and the
apparent power at *both* ends of each line. The start is flat: all voltages 1, all angles 0.

## Compare with the published costs

PGLib publishes the cost of the best known solution of each network, to five digits ([BASELINE.md](https://github.com/power-grid-lib/pglib-opf/blob/v23.07/BASELINE.md)):

```python
published = {"case5_pjm": 1.7552e4, "case14_ieee": 2.1781e3, "case30_ieee": 8.2085e3,
             "case57_ieee": 3.7589e4, "case118_ieee": 9.7214e4}
cases = {name: read(name) for name in published}
best = {name: opf(case) for name, case in cases.items()}
for name, cost in published.items():
    print(f"{name:13} {best[name]['cost']:9.2f}   published {cost:9.1f}")
```

```text
case5_pjm      17551.89   published   17552.0
case14_ieee     2178.08   published    2178.1
case30_ieee     8208.52   published    8208.5
case57_ieee    37589.34   published   37589.0
case118_ieee   97213.61   published   97214.0
```

All five agree. The network with 118 buses takes about a tenth of a second.

## Check it with another program

The same formulas are in the model and in its result, so a wrong sign would not show. A power flow program that knows nothing of this code is a better judge. Give it the output and voltage of
every generator, and see whether it finds the same network:

```python
import openflux

result = best["case118_ieee"]
bus, gen, branch, *_ = cases["case118_ieee"]
voltage = dict(zip(bus[:, 0], result["v"]))
document = openflux.load("pglib_opf_case118_ieee.m").to_dict()
for unit, p in zip(document["generators"], result["P"]):
    unit |= {"p_mw": float(p), "vm_setpoint_pu": float(voltage[unit["bus"]])}
check = openflux.solve(openflux.Network.from_dict(document))

print(check.status)
print(f"voltages differ by {abs(check.buses['vm_pu'] - result['v']).max():.6f} pu at most")
print(f"reactive power by  {abs(check.generators['q_mvar'] - result['Q']).max():.6f} Mvar")
print(f"highest loading    {np.nanmax(check.branches['loading_percent']):.3f} %")
print(f"losses             {check.branches['p_from_mw'].sum() + check.branches['p_to_mw'].sum():.1f} MW")
```

```text
converged
voltages differ by 0.000000 pu at most
reactive power by  0.000000 Mvar
highest loading    100.000 %
losses             138.7 MW
```

The dispatch of the [DC version](/learn/guides/dc-opf-python) failed this test: with it, lines went up to 18 % over their limit, or 5 % after a correction for the losses. Here the fullest lines are at 100 %, and no more.

## What limits the network

```python
full = [f"{a:.0f}-{b:.0f}" for a, b in branch[result["loading"] > 0.9999, :2]]
print("full lines:", *full)
print(f"voltages {result['v'].min():.3f} to {result['v'].max():.3f}, {np.sum(result['v'] > 1.0599)} buses at the upper limit of 1.06")
price = result["price"]
print(f"prices {price.min():.2f} (bus {bus[price.argmin(), 0]:.0f}) to {price.max():.2f} (bus {bus[price.argmax(), 0]:.0f})")
```

```text
full lines: 49-69 100-103
voltages 0.984 to 1.060, 11 buses at the upper limit of 1.06
prices 24.61 (bus 89) to 34.93 (bus 42)
```

High voltages mean small currents, and small losses. So the optimum pushes the voltages up until a bus reaches its limit. That is typical of an AC optimum, and one reason to look at the upper limits
in your data. With 1.10 instead of 1.06 this network costs 0.3 % less, and loses 130 MW instead of 139.

The price of a bus is the dual value of its active balance: what one more MW there costs. Ask for a tenth of a MW at the dearest bus to see that it is true:

```python
more = bus.copy()
more[price.argmax(), 2] += 0.1
extra = opf((more, *cases["case118_ieee"][1:]))["cost"] - result["cost"]
print(f"{extra / 0.1:.2f} per MW, price {price.max():.2f}")
```

```text
34.94 per MW, price 34.93
```

![Price at each of the 118 buses, from the cheapest to the dearest bus. DC: 24.6 to 28.7, with most buses near 26 to 27. AC: 24.6 to 34.9, and higher than DC at almost every bus.](ac-dc-prices-118.svg "Prices of the 118 buses, each line sorted from low to high. AC: this guide. DC: the guide on DC optimal power flow, without losses.")

The AC prices are higher at 109 of the 118 buses. Losses explain much of it: one MW more at bus 42 needs 1.16 MW more from the generators, and at the margin losses count twice as much as on average, because
they grow with the square of the current. The full lines add the rest: without line limits, the highest price is 30.84.

## Is there something cheaper?

IPOPT looks for a point where no small step makes it cheaper. The AC equations are not convex, so there could be a better point elsewhere. Two things help to judge that.

**Other starting points.** Start from random voltages and angles, and see where it ends:

```python
for name in ("case5_pjm", "case14_ieee", "case30_ieee"):
    found = [r["cost"] for i in range(20) if (r := opf(cases[name], seed=i))]
    print(f"{name:12} solved {len(found)} of 20, costs {min(found):.1f} to {max(found):.1f}")
```

```text
case5_pjm    solved 20 of 20, costs 17551.9 to 17551.9
case14_ieee  solved 9 of 20, costs 2178.1 to 2178.1
case30_ieee  solved 5 of 20, costs 8208.5 to 8208.5
```

No other optimum shows up. But many starts lead nowhere, and with 57 or 118 buses none of the 20 did. A flat start, or the result of a power flow, is a much better place to begin than a
random one. It is also no proof: networks with several local optima exist ([Bukhsh and others, 2013](https://doi.org/10.1109/TPWRS.2013.2274577)).

**A lower bound.** In the exact model *c*² + *s*² = *W*₁ *W*₂ for every line, and around every loop the angles add up to zero. Forget the loops, and ask only for *c*² + *s*² ≤ *W*₁ *W*₂.
Now the allowed points form a convex set, so a local optimum is the global one. Every real solution is still allowed, so no real solution can be cheaper:

```python
for name in ("case5_pjm", "case14_ieee", "case30_ieee", "case57_ieee"):
    bound, cost = opf(cases[name], relax=True)["cost"], best[name]["cost"]
    print(f"{name:12} bound {bound:9.2f}, solution {cost:9.2f}, gap {100 * (1 - bound / cost):5.2f} %")
```

```text
case5_pjm    bound  14999.71, solution  17551.89, gap 14.54 %
case14_ieee  bound   2175.70, solution   2178.08, gap  0.11 %
case30_ieee  bound   6662.15, solution   8208.52, gap 18.84 %
case57_ieee  bound  37529.71, solution  37589.34, gap  0.16 %
```

For 14 and 57 buses this settles it: at most 0.2 % can be left. For 5 and 30 buses the bound is too weak to say much. That does not make the solution bad, it only
leaves the question open. PGLib lists these gaps too, in the column SOC, equal to within 0.01. This is the second-order cone relaxation of Jabr (2006). IPOPT is slow at it for larger networks; use a conic solver there, such as Clarabel or MOSEK.

## When it does not work

- **No solution.** Try whether the case has one: remove the line limits first, then widen the voltage limits. A plain [power flow](/learn/guides/power-flow-does-not-converge) that solves is a good starting point.
- **A rating of 0** means *no limit* in MATPOWER files. PGLib has none, so this code would take it for a line that may carry nothing. Leave those lines out of the two limits.
- **Costs.** This code reads costs with three coefficients (`gencost` with model 2 and n = 3). Costs in pieces need another formula.
- **The sign of the prices** depends on how you write the balance and on the program. Test one bus as above.
- **Switches, tap positions and units that are on or off** are whole numbers, which IPOPT cannot choose. See [unit commitment](/learn/guides/unit-commitment-python) for those.

For studies, use a package that has this tested on many networks: [PowerModels.jl](https://lanl-ansi.github.io/PowerModels.jl/stable/), [MATPOWER](https://matpower.org), or
[pandapower](https://www.pandapower.org). Write it yourself when you want to change the model, such as adding batteries or another objective.

## Next

- The linear version, and why prices differ between buses: [DC optimal power flow in Python](/learn/guides/dc-opf-python).
- Without a network: [economic dispatch](/learn/guides/economic-dispatch-python).
- The equations in this model, solved by hand: [Newton-Raphson in Python](/learn/guides/newton-raphson-python).

::tool[Move the demand and watch the prices part]{href="/engineer/locational-prices"}
