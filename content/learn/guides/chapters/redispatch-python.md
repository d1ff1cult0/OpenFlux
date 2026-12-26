# Redispatch in Python: which plants relieve an overloaded line?

A line is overloaded, and one plant has to produce more and another less. Which two, and by how much?
For small changes the slope of the power flow answers it: the change of every loading per MW at every bus.
This guide takes those slopes at an AC solution, picks a pair of plants, finds the smallest redispatch with a
small linear program, and checks each answer with a full power flow.

```sh
pip install openflux-engine scipy pandapower --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
```

## The overload

The IEEE 118-bus network, with the line between buses 69 and 77 out for maintenance:

```python
import numpy as np
import openflux
from openflux.matrices import flow_sensitivities

document = openflux.balance(openflux.load("example:ieee118")).to_dict()
for branch in document["branches"]:
    if (branch["from"], branch["to"]) == (69, 77):
        branch["in_service"] = False

def dispatch(change):
    """The network with other generation: MW per bus."""
    units = [g | {"p_mw": g["p_mw"] + change.get(g["bus"], 0.0)} for g in document["generators"]]
    return openflux.Network.from_dict(document | {"generators": units})

def worst(result, count=3):
    table = result.branches
    order = np.argsort(-np.nan_to_num(table["loading_percent"]))[:count]
    return ", ".join(f"{table['from'][k]}-{table['to'][k]} {table['loading_percent'][k]:.1f} %" for k in order)

net = dispatch({})
base = openflux.solve(net)
print(worst(base))
```

```text
69-75 113.2 %, 69-70 98.4 %, 38-65 96.0 %
```

## What one MW does

`flow_sensitivities` gives the change of every flow, every loading and the losses, per MW and per Mvar that enters at
a bus. `loading_p` is in percentage points per MW, with a row per branch and a column per bus:

```python
s = flow_sensitivities(net, base)
print(s.loading_p.shape)

position = {int(number): i for i, number in enumerate(base.buses["id"])}
line = int(np.nanargmax(base.branches["loading_percent"]))
plants = {g["bus"]: g for g in document["generators"] if g["p_max_mw"] > 0}
effect = {bus: s.loading_p[line, position[bus]] for bus in plants}

ranked = sorted(effect, key=effect.get)
for bus in ranked[:6] + ranked[-4:]:
    p, most = plants[bus]["p_mw"], plants[bus]["p_max_mw"]
    print(f"bus {bus:>3}: {effect[bus]:+.3f} % per MW, runs at {p:.0f} of {most:.0f} MW")
```

```text
(186, 118)
bus  87: -0.140 % per MW, runs at 7 of 10 MW
bus 111: -0.136 % per MW, runs at 53 of 79 MW
bus 103: -0.133 % per MW, runs at 73 of 108 MW
bus  89: -0.132 % per MW, runs at 429 of 637 MW
bus 100: -0.129 % per MW, runs at 439 of 653 MW
bus  80: -0.127 % per MW, runs at 342 of 509 MW
bus  66: -0.048 % per MW, runs at 527 of 784 MW
bus  46: -0.047 % per MW, runs at 13 of 20 MW
bus  49: -0.046 % per MW, runs at 150 of 223 MW
bus  69: +0.000 % per MW, runs at 795 of 1182 MW
```

A MW at a bus has to leave somewhere, and here that is the slack bus, 69. So its own value is 0, and
the others say what happens when they take over from bus 69. For two other plants the *difference* counts, and
that does not depend on the choice of the slack bus.

## The best pair

The plant with the lowest value goes up and the one with the highest goes down. The size follows from the slope:

```python
def pair(up, down, target=100.0):
    slope = effect[up] - effect[down]
    p = (target - base.branches["loading_percent"][line]) / slope
    room = min(plants[up]["p_max_mw"] - plants[up]["p_mw"], plants[down]["p_mw"])
    return p, room

for up, down in ((80, 69), (89, 69), (111, 69), (100, 10)):
    p, room = pair(up, down)
    after = openflux.solve(dispatch({up: p, down: -p}))
    print(f"{p:5.1f} MW from bus {down} to bus {up} (room for {room:.0f}): "
          f"line at {after.branches['loading_percent'][line]:.2f} %, highest {worst(after, 1)}")
```

```text
104.0 MW from bus 69 to bus 80 (room for 167): line at 100.12 %, highest 69-75 100.1 %
100.0 MW from bus 69 to bus 89 (room for 208): line at 100.47 %, highest 69-75 100.5 %
 97.2 MW from bus 69 to bus 111 (room for 26): line at 101.08 %, highest 69-75 101.1 %
326.0 MW from bus 10 to bus 100 (room for 214): line at 106.30 %, highest 38-65 162.6 %
```

The first three end within about 1 % of the target of 100 %, so the straight line is good enough to choose with. Two things
go wrong, though. The plant at bus 111 has too little room. And moving power from bus 10 to bus 100, two
places that both seem to help, needs 326 MW and overloads another line by more than half. A pair has to be
judged on every line, not on one.

## The smallest redispatch

With many plants, many lines and limits this is a linear program. Every plant goes up or down, the sum is zero, and no
line may exceed 100 % by the slopes. The goal is to move as few MW as possible. After a full power flow the
slopes are taken again at the new point, so that the end result holds in the AC power flow and not only on the straight line:

```python
from scipy.optimize import linprog

buses = list(plants)
column = [position[bus] for bus in buses]
p0 = np.array([plants[bus]["p_mw"] for bus in buses])
room_up = np.array([plants[bus]["p_max_mw"] for bus in buses]) - p0

def redispatch(cost_up, cost_down, limit=100.0, close=0.05):
    move, rows, limits = np.zeros(len(buses)), [], []
    while True:
        network = dispatch(dict(zip(buses, move)))
        now = openflux.solve(network)
        loading = now.branches["loading_percent"]
        if np.nanmax(loading) < limit + close:
            return move, now
        rated = np.isfinite(loading)
        slope = flow_sensitivities(network, now, buses=column).loading_p[rated]
        rows.append(np.hstack([slope, -slope]))                      # up, then down
        limits.append(limit - loading[rated] + slope @ move)
        found = linprog(
            np.concatenate([cost_up, cost_down]),
            A_ub=np.vstack(rows), b_ub=np.concatenate(limits),
            A_eq=np.concatenate([np.ones(len(buses)), -np.ones(len(buses))])[None], b_eq=[0.0],
            bounds=[(0, u) for u in room_up] + [(0, d) for d in p0],
        )
        move = found.x[: len(buses)] - found.x[len(buses) :]

one = np.ones(len(buses))
move, after = redispatch(one, one)
print({bus: round(float(mw), 1) for bus, mw in zip(buses, move) if abs(mw) > 0.05})
print(f"{np.clip(move, 0, None).sum():.1f} MW moved; {worst(after)}")
```

```text
{69: -102.2, 87: 3.3, 89: 55.3, 103: 28.5, 111: 15.2}
102.2 MW moved; 69-75 100.0 %, 38-65 96.5 %, 42-49 91.3 %
```

The total is what counts here. The plants from bus 80 to bus 111 have nearly the same effect, so
another version of the solver can divide the MW among them in another way and be just as good. In practice the
prices decide: put what a MW more costs at every plant in `cost_up`, and what a MW less saves, with a minus
sign, in `cost_down`. The program keeps the limits of earlier rounds, because it would otherwise jump back and forth between
two solutions that each look right from the other one.

## What it does to the losses

`loss_p` is the marginal loss of a bus: how much the losses of the whole network change per MW there, taken over from
the slack bus. Next to it, what a full power flow says for 1, 10 and 100 MW:

```python
def lost(change):
    return openflux.solve(dispatch(change)).summary["branch_losses_mw"] - base.summary["branch_losses_mw"]

for bus in (10, 80, 89):
    real = [1000 * lost({bus: p, 69: -p}) / p for p in (1, 10, 100)]
    print(f"bus {bus:>2}: {1000 * s.loss_p[position[bus]]:+7.1f} kW per MW; "
          + ", ".join(f"{p} MW: {value:+.1f}" for p, value in zip((1, 10, 100), real)))
```

```text
bus 10:  -125.6 kW per MW; 1 MW: -125.3, 10 MW: -122.4, 100 MW: -94.6
bus 80:   -35.8 kW per MW; 1 MW: -35.8, 10 MW: -35.1, 100 MW: -28.6
bus 89:    +9.6 kW per MW; 1 MW: +9.9, 10 MW: +13.0, 100 MW: +43.2
```

Losses grow with the square of the current, so this slope changes quickly on the way. A loading is much straighter.

## Compared with the PTDF

A [PTDF](/learn/guides/ptdf-lodf-python) is the same slope for the linear DC power flow, in MW per MW. Divided by the
rating it can stand next to the values above:

```python
from openflux.matrices import ptdf

rating = document["branches"][line]["rate_a_mva"]
linear = 100 * ptdf(net, branches=[line])[0] / rating
for bus in (89, 80, 10, 12, 49):
    print(f"bus {bus:>2}: AC {effect[bus]:+.3f}, DC {linear[position[bus]]:+.3f} % per MW")
```

```text
bus 89: AC -0.132, DC -0.137 % per MW
bus 80: AC -0.127, DC -0.126 % per MW
bus 10: AC -0.089, DC -0.078 % per MW
bus 12: AC -0.095, DC -0.079 % per MW
bus 49: AC -0.046, DC -0.042 % per MW
```

The order of the plants is about the same, and for a first choice the PTDF does. The difference is up to a sixth here,
because the DC power flow knows no reactive power, losses or voltages. The PTDF does have an advantage of its own: it is
the same for every dispatch.

## With a pandapower net

The same call has labels there. Rows are lines and transformers of the net, columns its buses, and the loading is
pandapower's `loading_percent`:

```python
import pandapower.networks as nw
from openflux.pandapower import from_pandapower

grid = nw.create_cigre_network_mv(with_der="pv_wind")
tables = from_pandapower(grid).flow_sensitivities()
print(tables.loading_p.loc[[("line", 0), ("line", 1), ("trafo", 0)], [3, 8, 11]].round(2))
print(tables.loading_q.loc[("line", 0), [3, 8, 11]].round(2).to_dict())
print(tables.loss_p[[3, 8, 11]].round(4).to_dict())
```

```text
                  3      8      11
element index                     
line    0     -19.69 -19.76 -19.87
        1     -19.48 -19.55 -19.66
trafo   0      -4.29  -4.30  -4.32
{3: -10.28, 8: -10.37, 11: -10.41}
{3: -0.0582, 8: -0.0602, 11: -0.0639}
```

A MW of generation at any of these buses takes 20 percentage points off the first cable. The second line of the output has
the effect of a Mvar, which the PTDF cannot give, and the last one the losses in MW per MW.

## What to look out for

- **Small changes.** The slope holds at one operating point. Take it again after a large change, as the program above does,
  and check the end with a full power flow.
- **The [slack bus](/learn/guides/distributed-slack-python)** covers the difference. Values of single buses depend on where it is, differences between two buses do
  not, apart from the losses.
- **Direction.** Generation counts as positive. For a load, change the sign.
- **N-1.** This guide looks at one topology. For a dispatch that has to survive outages as well, run
  [`openflux.screen`](/learn/guides/n-1-python) on the result.
- This is a study of one line, not an optimal power flow: OpenFlux does not have one. For dispatch by cost with all
  constraints, PyPSA, pandapower and MATPOWER have solvers; [the linear version in SciPy](/learn/guides/dc-opf-python) is a page of code.

::tool[See every single outage of this network in the browser, line 69-77 included]{href="/engineer/lab?case=pglib_case118_ieee&experiment=n-1&balance=1&run=1"}

The slopes for the voltages are in [Voltage sensitivity in Python](/learn/guides/voltage-sensitivity-python).
