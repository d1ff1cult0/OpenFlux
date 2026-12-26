# Slack bus and distributed slack in Python

A power flow needs one bus that takes whatever power is left over: the slack bus. If the plan for the generators does not
add up, that one bus delivers the whole difference, and where it is changes the flows and the losses. A distributed slack shares the
difference over many generators, as a real power system does. This guide measures how much the choice matters in the IEEE 118-bus network,
and shares the difference with a few lines around an ordinary power flow.

![Losses for 18 choices of the slack bus, from 133 MW with bus 12 to 205 MW with bus 111. A line at 156 MW marks the losses with the difference shared over all plants.](slack-choice-118.svg "Losses of the IEEE 118-bus network with 5 % more load than planned, for each plant as the slack bus. With bus 87 there is no solution. Computed with OpenFlux.")

## What the slack bus does

```sh
pip install openflux-engine pandapower --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.21.0
```

At every other bus the active power is given. The losses are only known after the solution, so the powers can never all be given:
one bus has to stay free. Its voltage angle is the zero of all other angles. More about this is in the lesson
[The power-flow problem](/learn/power-flow-fundamentals/power-flow).

```python
import numpy as np
import openflux

file = openflux.load("example:ieee118")          # or "case.m", "case.raw"
result = openflux.solve(file)
at = list(file.generators["bus"]).index(69)      # the slack bus of this network
print(f"load {result.summary['load_mw']:.0f} MW, losses {result.summary['branch_losses_mw']:.0f} MW")
print(f"plant at bus 69: {file.generators['p_mw'][at]:.0f} MW in the file, {result.generators['p_mw'][at]:.0f} MW in the solution, "
      f"{file.generators['p_max_mw'][at]:.0f} MW at most")
```

```text
load 4242 MW, losses 244 MW
plant at bus 69: 591 MW in the file, 1820 MW in the solution, 1182 MW at most
```

The set points in this file, a benchmark for optimal power flow, are far too low for its load. The slack bus fills the gap without a word, and delivers
more than its plant can. Always look at this number before you use the other results.

## If nothing is left over, the choice does not matter

`openflux.balance` returns the network with set points that cover the load and the losses. That is the plan for the rest of
this guide. The function below puts the slack bus where we want it, and can change the load and the set points:

```python
net = openflux.balance(file)
buses = list(net.generators["bus"])
planned = net.generators["p_mw"]

def network(slack, load=1.0, p_mw=planned):
    document = net.to_dict()
    for bus in document["buses"]:
        if bus["kind"] == "slack":
            bus["kind"] = "pv"
        if bus["id"] == slack:
            bus["kind"] = "slack"
    for item in document["loads"]:
        item["p_mw"] *= load
        item["q_mvar"] *= load
    for generator, p in zip(document["generators"], p_mw):
        generator["p_mw"] = float(p)
    return openflux.Network.from_dict(document)

def show(name, result):
    k = result.branches["loading_percent"].argmax()
    line = f"{result.branches['from'][k]}-{result.branches['to'][k]}"
    print(f"{name:10} losses {result.summary['branch_losses_mw']:6.2f} MW, highest loading {result.branches['loading_percent'][k]:5.1f} % "
          f"on {line:6}, {(result.branches['loading_percent'] > 100).sum()} overloaded")

for slack in (69, 10, 89):
    show(f"slack {slack}", openflux.solve(network(slack)))
```

```text
slack 69   losses 141.30 MW, highest loading  96.8 % on 69-75 , 0 overloaded
slack 10   losses 141.30 MW, highest loading  96.8 % on 69-75 , 0 overloaded
slack 89   losses 141.30 MW, highest loading  96.8 % on 69-75 , 0 overloaded
```

Three times the same answer. Only the angles are measured from another bus. So the slack bus is not the problem. What it has to
cover is.

## Something is left over

Now all loads are 5 % higher than planned: 212 MW. Try five plants as the slack bus:

```python
def try_slack(slack):
    result = openflux.solve(network(slack, 1.05))
    show(f"slack {slack}", result)
    k = buses.index(slack)
    print(f"{'':10} plant goes from {planned[k]:.0f} to {result.generators['p_mw'][k]:.0f} MW, of {net.generators['p_max_mw'][k]:.0f} MW at most")

for slack in (12, 10, 69, 100, 89):
    try_slack(slack)
```

```text
slack 12   losses 133.24 MW, highest loading  98.1 % on 69-75 , 0 overloaded
           plant goes from 57 to 261 MW, of 85 MW at most
slack 10   losses 147.40 MW, highest loading  98.2 % on 69-75 , 0 overloaded
           plant goes from 340 to 558 MW, of 505 MW at most
slack 69   losses 167.81 MW, highest loading 113.4 % on 69-75 , 4 overloaded
           plant goes from 795 to 1034 MW, of 1182 MW at most
slack 100  losses 177.63 MW, highest loading 122.4 % on 94-100, 2 overloaded
           plant goes from 439 to 688 MW, of 653 MW at most
slack 89   losses 185.48 MW, highest loading 117.0 % on 89-92 , 2 overloaded
           plant goes from 429 to 685 MW, of 637 MW at most
```

One network and one load, and the losses go from 133 to 185 MW. Some choices overload branches and others do not, and not the same ones. The
lowest losses are with bus 12, whose plant would have to deliver three times what it can. All 19 plants in turn, as in the figure:

```python
losses, beyond = {}, 0
for k, slack in enumerate(buses):
    if net.generators["p_max_mw"][k] > 0:
        result = openflux.solve(network(slack, 1.05))
        losses[slack] = result.summary["branch_losses_mw"] if result.converged else np.nan
        beyond += result.converged and result.generators["p_mw"][k] > net.generators["p_max_mw"][k]
print(f"{len(losses)} plants, losses from {np.nanmin(list(losses.values())):.0f} to {np.nanmax(list(losses.values())):.0f} MW")
print("no solution with the slack at", [int(bus) for bus, loss in losses.items() if np.isnan(loss)])
print(f"{beyond} would have to deliver more than they can")
```

```text
19 plants, losses from 133 to 205 MW
no solution with the slack at [87]
16 would have to deliver more than they can
```

Bus 87 has a plant of 10 MW at the end of a single line. That line cannot carry the difference, so there is no solution at all.

## Share the difference

Give every generator $i$ a *participation factor* $\alpha_i$, with a sum of 1, and let the difference $\Delta$ change all of them:

$$
P_i = P_i^\text{planned} + \alpha_i \Delta .
$$

$\Delta$ contains the losses, and those depend on the flows, so it takes a few rounds. Solve, see what the slack bus delivers beyond its own
share, add that to $\Delta$, and repeat until nothing is left for it:

```python
def share(factors, load=1.05, slack=69, tolerance=1e-4, report=False):
    factors = factors / factors.sum()
    k = buses.index(slack)
    delta = 0.0
    for count in range(1, 50):
        p = planned + factors * delta
        result = openflux.solve(network(slack, load, p))
        rest = result.generators["p_mw"][k] - p[k]
        if report:
            print(f"round {count}: shared {delta:8.4f} MW, left for the slack bus {rest:9.5f} MW")
        if abs(rest) < tolerance:
            return result
        delta += rest
    raise RuntimeError("the shares do not settle")

capacity = net.generators["p_max_mw"]
shared = share(capacity, report=True)
```

```text
round 1: shared   0.0000 MW, left for the slack bus 238.60958 MW
round 2: shared 238.6096 MW, left for the slack bus -11.88649 MW
round 3: shared 226.7231 MW, left for the slack bus   0.47342 MW
round 4: shared 227.1965 MW, left for the slack bus  -0.01909 MW
round 5: shared 227.1774 MW, left for the slack bus   0.00077 MW
round 6: shared 227.1782 MW, left for the slack bus  -0.00003 MW
```

Every round leaves about a twentieth of the rest, because the losses change only a little when the power comes from elsewhere. The reference bus no longer
matters:

```python
for slack in (69, 12, 89):
    show(f"slack {slack}", share(capacity, slack=slack))
```

```text
slack 69   losses 156.37 MW, highest loading 101.8 % on 69-75 , 2 overloaded
slack 12   losses 156.37 MW, highest loading 101.8 % on 69-75 , 2 overloaded
slack 89   losses 156.37 MW, highest loading 101.8 % on 69-75 , 2 overloaded
```

## Compare with pandapower

pandapower has this built in: `runpp(net, distributed_slack=True)`, with the factors in the column `slack_weight`. It does not repeat
the power flow, but adds $\Delta$ to the unknowns of Newton-Raphson.

```python
import pandapower as pp
from openflux.pandapower import to_pandapower

other = to_pandapower(network(69, 1.05))
other.gen["slack_weight"] = other.gen["max_p_mw"]
at_slack = other.gen["bus"] == 69
other.ext_grid["slack_weight"] = other.gen.loc[at_slack, "slack_weight"].sum()
other.gen.loc[at_slack, "slack_weight"] = 0
pp.runpp(other, distributed_slack=True, tolerance_mva=1e-6, numba=False)

print(f"losses {other.res_line.pl_mw.sum() + other.res_trafo.pl_mw.sum():.2f} MW")
print(f"largest difference {abs(other.res_bus.vm_pu.values - shared.buses['vm_pu']).max():.5f} pu, "
      f"{abs(other.res_bus.va_degree.values - shared.buses['va_deg']).max():.5f} degrees")
```

```text
losses 156.37 MW
largest difference 0.00000 pu, 0.00000 degrees
```

The three lines in the middle are about bus 69, which has both a generator and the external grid. An `ext_grid` has no set point,
so pandapower counts its power from zero. The plan is in the generator, and the external grid takes over its weight, not a second one.
Leave the weight in both places and bus 69 gets a double share.

PyPSA has the same as `n.pf(distribute_slack=True)`. See [AC power flow for PyPSA
snapshots](/learn/guides/pypsa-ac-power-flow).

## Which factors?

The factors are a choice too, and the result depends on them:

```python
west = np.where(net.generators["bus"] < 40, capacity, 0)
three = np.where(np.isin(net.generators["bus"], [10, 69, 89]), capacity, 0)
for name, factors in (("capacity", capacity), ("10, 69, 89", three), ("below 40", west)):
    show(name, share(factors))
```

```text
capacity   losses 156.37 MW, highest loading 101.8 % on 69-75 , 2 overloaded
10, 69, 89 losses 161.05 MW, highest loading 104.6 % on 69-75 , 1 overloaded
below 40   losses 145.66 MW, highest loading  96.7 % on 69-75 , 0 overloaded
```

- **In proportion to the capacity** is the usual choice. In the first seconds after a disturbance the governors of all plants react in proportion to
  their rating, if they have the same droop.
- **Only the plants with secondary control** is closer to the minutes after that. They bring the frequency back, and the others return to their plan.
- **By the room that is left** keeps every plant within its limits. `openflux.balance(network(69, 1.05))` does that in one call.
- **By cost** is no longer a power flow but a dispatch: see [economic dispatch](/learn/guides/economic-dispatch-python).

The loop above does not look at limits. If a share takes a plant beyond its maximum, fix it there, set its factor to zero, and share again.
The limits of the [reactive power](/learn/guides/reactive-limits-python) need a loop of their own.

## When it matters

- **Nothing is left over**: use any slack bus. The losses alone are often enough, though: in
  [a German network](/learn/guides/pypsa-ac-power-flow) with a dispatch without losses, the two lines at the slack bus reach 177 %.
- **The network hangs on a larger grid**, like a distribution feeder: the substation is the slack bus, and in reality too. Do not share.
- **You raise the load or move generation**: decide who delivers it. For a [PV curve](/learn/guides/pv-curve) and for the
  [outage of a plant](/learn/guides/n-1-python) the answer depends on it.
- **You use PTDFs**: their values belong to one slack bus. Differences between two buses do not. See
  [PTDF and LODF in Python](/learn/guides/ptdf-lodf-python).

Whatever you choose, write it down. Two programs with the same network and another slack give different losses, and neither is wrong.

::tool[Change the plants of a network and watch the slack bus]{href="/engineer/grid?case=pglib_case118_ieee"}
