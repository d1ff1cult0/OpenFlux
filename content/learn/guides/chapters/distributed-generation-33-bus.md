# Distributed generation on the 33-bus feeder: the best place and size for one unit

Where should a generator go on a distribution feeder, and how large should it be, for the lowest losses? The 33-bus network of Baran and Wu is the
usual test, and papers search it with formulas, swarms and genetic algorithms. For one unit you can simply try everything: 32 buses and 500
sizes are 16,000 power flows, less than a second of work. This guide does that in Python, looks at the voltages and at lower load, and compares the
answer with published ones. They come in two groups, because two versions of the network are in use.

![Losses against the size of one unit at bus 6, 30, 25 or 18. Every curve falls and rises again. The lowest point is 104 kW with 2.58 MW at bus 6. At bus 18 a unit of 1.81 MW or more gives more losses than the 203 kW without one.](dg-losses-33.svg "Losses of the 33-bus feeder with one unit of up to 4 MW at one of four buses, at full load. The dots are the best sizes. Computed with OpenFlux.")

## Read the network

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
curl -O https://raw.githubusercontent.com/MATPOWER/matpower/master/data/case33bw.m
```

```python
import numpy as np
import openflux

feeder = openflux.load("case33bw.m")
result = openflux.solve(feeder)
before = 1000 * result.summary["branch_losses_mw"]
print(f"load {result.summary['load_mw']:.3f} MW, losses {before:.2f} kW, lowest voltage {result.summary['vm_min_pu']:.4f} pu")
```

```text
load 3.715 MW, losses 202.68 kW, lowest voltage 0.9131 pu
```

## Try every place and size

A unit with a fixed power is a negative load. Put one at every bus but the substation, with zero power, and switch on one at a time in a table:
a row for every power flow, a column for every load. `solve_scenarios` solves the rows on all cores.

```python
sizes = np.arange(0, 5.005, 0.01)                # MW
places = np.arange(2, 34)

def try_all(net, mvar_per_mw=0.0, load=1.0):
    """Losses in kW and lowest and highest voltage in pu, a row per place and a column per size."""
    document = net.to_dict()
    p = [item["p_mw"] * load for item in document["loads"]] + [0.0] * len(places)
    q = [item["q_mvar"] * load for item in document["loads"]] + [0.0] * len(places)
    document["loads"] += [{"bus": int(bus), "p_mw": 0.0, "q_mvar": 0.0, "in_service": True} for bus in places]
    place, size = (x.ravel() for x in np.meshgrid(np.arange(len(places)), sizes, indexing="ij"))
    p, q = np.tile(p, (len(size), 1)), np.tile(q, (len(size), 1))
    column = p.shape[1] - len(places) + place
    p[np.arange(len(size)), column] = -size
    q[np.arange(len(size)), column] = -size * mvar_per_mw
    flows = openflux.solve_scenarios(openflux.Network.from_dict(document), load_p_mw=p, load_q_mvar=q,
                                     outputs=["vm_pu", "p_from_mw", "p_to_mw"])
    assert flows.converged.all()
    losses = 1000 * np.nansum(flows.p_from_mw + flows.p_to_mw, axis=1)
    shape = len(places), len(sizes)
    return losses.reshape(shape), flows.vm_pu.min(axis=1).reshape(shape), flows.vm_pu.max(axis=1).reshape(shape)

losses, lowest, highest = try_all(feeder)
print(f"{losses.size:,} power flows")
best = losses.argmin(axis=1)                     # the best size at every place
for i in np.argsort(losses.min(axis=1))[:5]:
    print(f"bus {places[i]:2}: {sizes[best[i]]:.2f} MW, losses {losses[i].min():6.2f} kW, lowest voltage {lowest[i, best[i]]:.4f} pu")
```

```text
16,032 power flows
bus  6: 2.58 MW, losses 103.97 kW, lowest voltage 0.9511 pu
bus  7: 2.44 MW, losses 104.98 kW, lowest voltage 0.9521 pu
bus 26: 2.44 MW, losses 105.81 kW, lowest voltage 0.9491 pu
bus 27: 2.27 MW, losses 108.16 kW, lowest voltage 0.9467 pu
bus  8: 2.09 MW, losses 109.62 kW, lowest voltage 0.9475 pu
```

One unit of 2.58 MW at bus 6 halves the losses, nearly: 48.7 % less. That is the optimum to 0.01 MW, as there is nothing left to try. The exact size
matters little, because the curve is flat at the bottom:

```python
six = losses[places == 6][0]
good = sizes[six < 1.02 * six.min()]
print(f"bus 6: within 2 % of the lowest losses from {good[0]:.2f} to {good[-1]:.2f} MW")
for bus in (6, 30, 25, 18):
    row = losses[places == bus][0]
    worse = sizes[(row > row[0]) & (sizes > sizes[row.argmin()])]
    print(f"bus {bus:2}: best size {sizes[row.argmin()]:.2f} MW, more losses than without a unit "
          + (f"from {worse[0]:.2f} MW" if len(worse) else "at no size up to 5 MW"))
```

```text
bus 6: within 2 % of the lowest losses from 2.19 to 2.96 MW
bus  6: best size 2.58 MW, more losses than without a unit at no size up to 5 MW
bus 30: best size 1.54 MW, more losses than without a unit from 3.24 MW
bus 25: best size 1.30 MW, more losses than without a unit from 2.67 MW
bus 18: best size 0.85 MW, more losses than without a unit from 1.81 MW
```

At the end of the feeder a small unit is best, and one that is too large makes the losses worse than without it. The power then has to travel all the way back.

## Voltage

```python
i, k = np.argwhere(lowest >= 0.95)[np.argmin(sizes[np.argwhere(lowest >= 0.95)[:, 1]])]
print(f"smallest unit that keeps every bus at 0.95 pu: {sizes[k]:.2f} MW at bus {places[i]}, losses {losses[i, k]:.1f} kW")
end = highest[places == 18][0]
print(f"at bus 18 the voltage passes 1.05 pu from {sizes[end > 1.05][0]:.2f} MW")
```

```text
smallest unit that keeps every bus at 0.95 pu: 2.27 MW at bus 8, losses 110.3 kW
at bus 18 the voltage passes 1.05 pu from 2.09 MW
```

The unit with the lowest losses also lifts the lowest voltage from 0.913 to 0.951 pu. The place that needs the smallest unit for the voltage is another one.
The substation is at 1.00 pu here. With a higher voltage there, less room is left above. How much every bus can take is the question of
[hosting capacity](/learn/guides/hosting-capacity), and the slope at each bus is its
[voltage sensitivity](/learn/guides/voltage-sensitivity-python).

## With reactive power

The loads take 2.3 Mvar, and those cause losses too. A unit that delivers reactive power with a fixed power factor helps more:

```python
for factor in (1.00, 0.95, 0.90, 0.85, 0.80):
    table = try_all(feeder, np.tan(np.arccos(factor)))[0]
    i, k = np.unravel_index(table.argmin(), table.shape)
    print(f"power factor {factor:.2f}: bus {places[i]}, {sizes[k]:.2f} MW ({sizes[k] / factor:.2f} MVA), losses {table[i, k]:6.2f} kW")
```

```text
power factor 1.00: bus 6, 2.58 MW (2.58 MVA), losses 103.97 kW
power factor 0.95: bus 6, 2.82 MW (2.97 MVA), losses  71.63 kW
power factor 0.90: bus 6, 2.75 MW (3.06 MVA), losses  64.31 kW
power factor 0.85: bus 6, 2.62 MW (3.08 MVA), losses  61.66 kW
power factor 0.80: bus 6, 2.47 MW (3.09 MVA), losses  61.58 kW
```

At 0.85 the losses are 41 % lower than without reactive power, and three quarters of that gain is there at 0.95 already.

## Compare with published results

[Kaur and Jain (2016)](https://koreascience.kr/article/JAKO201606776010609.pdf) start from 202.661 kW and place a unit with a formula. It also ends at bus 6, with
2.4908 MW and 104.051 kW. The same size here:

```python
row = np.interp(2.4908, sizes, six)
print(f"2.4908 MW at bus 6: {row:.3f} kW, {row - six.min():.2f} kW more than the optimum")
```

```text
2.4908 MW at bus 6: 104.065 kW, 0.10 kW more than the optimum
```

The formula misses the best size by 0.09 MW, and that costs nothing worth mentioning. At a power factor of 0.85 they have 3.0139 MVA with 61.779 kW, and the search above 3.08 MVA with 61.66 kW.

Others report the same bus and nearly the same size with a smaller saving. A [recent comparison](https://arxiv.org/abs/2602.16565) lists 2.590 MW with 47.39 % less losses
for one method, and 2.575 MW with 50.72 % for another. A better search cannot explain that gap, because here every size was tried. The network can. MATPOWER has 0.7114 + j0.2351 ohm
for the line from bus 7 to 8. [Another copy](https://www.torontomu.ca/content/dam/cue/research/reports/33bus%20test%20system.pdf) has 1.7114 + j1.2351 ohm:

```python
document = feeder.to_dict()
ohm = document["base_mva"] / 12.66**2            # from ohms to per unit
line = next(b for b in document["branches"] if (b["from"], b["to"]) == (7, 8))
print(f"in this file: {line['r_pu'] / ohm:.4f} + j{line['x_pu'] / ohm:.4f} ohm")
line["r_pu"], line["x_pu"] = 1.7114 * ohm, 1.2351 * ohm
variant = openflux.Network.from_dict(document)

other_before = 1000 * openflux.solve(variant).summary["branch_losses_mw"]
other, other_lowest, _ = try_all(variant)
i, k = np.unravel_index(other.argmin(), other.shape)
print(f"without a unit {other_before:.2f} kW")
print(f"best: bus {places[i]}, {sizes[k]:.2f} MW, losses {other[i, k]:.2f} kW, {100 * (1 - other[i, k] / other_before):.2f} % less, "
      f"lowest voltage {other_lowest[i, k]:.4f} pu")
print(f"losses of this file against the start of the other: {100 * (1 - six.min() / other_before):.1f} % less")
```

```text
in this file: 0.7114 + j0.2351 ohm
without a unit 211.00 kW
best: bus 6, 2.59 MW, losses 111.03 kW, 47.38 % less, lowest voltage 0.9424 pu
losses of this file against the start of the other: 50.7 % less
```

| Line 7-8 | Losses without | Best unit | Losses with | Saved |
|:--|--:|:--|--:|--:|
| 0.7114 + j0.2351 ohm (MATPOWER) | 202.68 kW | 2.58 MW at bus 6 | 103.97 kW | 48.7 % |
| 1.7114 + j1.2351 ohm | 211.00 kW | 2.59 MW at bus 6 | 111.03 kW | 47.4 % |

So look at the losses *without* a unit first: about 203 kW, or about 211 kW as [here](https://doi.org/10.30521/jes.1527231). Results that start from different ones cannot be compared, also not as a percentage.
The comparison also gives the lowest voltage for its two rows, 0.9425 and 0.9511 pu, and those are the values of the two versions. Its 50.72 % is what
you get if you divide the losses of one version by the start of the other. We cannot see from the paper whether that is what happened, and
we do not know which line values the original publication has.

## One moment is not a year

All of this is at full load. With less load the same unit is too large:

```python
for level in (1.00, 0.75, 0.50, 0.25):
    row = try_all(feeder, load=level)[0][places == 6][0]
    print(f"{100 * level:3.0f} % load: {row[0]:6.2f} kW without, {row[sizes.searchsorted(2.575)]:6.2f} kW with 2.58 MW, "
          f"best size {sizes[row.argmin()]:.2f} MW")
```

```text
100 % load: 202.68 kW without, 103.97 kW with 2.58 MW, best size 2.58 MW
 75 % load: 109.75 kW without,  63.46 kW with 2.58 MW, best size 1.90 MW
 50 % load:  47.07 kW without,  48.12 kW with 2.58 MW, best size 1.25 MW
 25 % load:  11.38 kW without,  55.54 kW with 2.58 MW, best size 0.62 MW
```

At half load the "optimal" unit no longer saves anything, and at a quarter it multiplies the losses by five. The best size follows the load. A unit for a real feeder
needs a year of load and production, and the sum of the losses over it. The guide on the [backward/forward sweep](/learn/guides/backward-forward-sweep) solves
a year of hours on this feeder at once.

## Before you use this

- **Two or more units.** Trying everything still works for two: 496 pairs of buses with 20 by 20 sizes are 198,400 power flows. For three, use a search, and check it with
  this method for one and two.
- **The unit has a fixed power factor.** One that holds its voltage makes its bus a PV bus, and gives other results.
- **Losses are one goal.** The file has no limits for the lines, and the cost of the unit is not in the sum.
- **Open and closed switches** change the answer. The feeder here is the published layout; [another one](/learn/guides/feeder-reconfiguration) loses 31 % less
  without any unit.

To check the numbers, the best unit at each power factor was solved with PYPOWER too. The voltages differ by less than 1e-8 pu and the losses by less than 0.0001 kW.

The network is from M. E. Baran and F. F. Wu, *Network reconfiguration in distribution systems for loss reduction and load balancing*, IEEE Transactions on Power
Delivery 4(2), 1989, as distributed with MATPOWER.

::tool[Open the feeder with 2.58 MW at bus 6, and move or change the unit]{href="/engineer/grid?case=case33bw&add=g6&set=g2p:2.58,g2q:0,n6k:1"}
