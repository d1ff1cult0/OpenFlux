# A power-flow dataset for machine learning: 100,000 samples in seconds

A neural network that replaces or speeds up a power flow needs many solved examples. Making them is often the slow part, and
mistakes in the data come back in the results. This guide makes 100,000 AC power flows of the IEEE 118-bus network and
nearly 190,000 more with thousands of other topologies, checks every sample, and gives two simple baselines that a model has to beat.

```sh
pip install openflux-engine scipy --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.18.0
```

## Random loads, and a dispatch that covers them

```python
import time
import numpy as np
import openflux

net = openflux.load("example:ieee118")  # or your own MATPOWER or PSS/E file
document = net.to_dict()
loads, plants = document["loads"], document["generators"]
p0 = np.array([x["p_mw"] for x in loads])
q0 = np.array([x["q_mvar"] for x in loads])
most = np.array([x["p_max_mw"] for x in plants])

def sample(count, rng):
    """Random loads, and a random dispatch that covers them."""
    level = rng.uniform(0.6, 1.1, (count, 1))  # the hour: the same for every load
    own = rng.normal(1.0, 0.15, (count, len(p0))).clip(0.3)  # and every load for itself
    p = p0 * level * own
    q = q0 * level * own * rng.normal(1.0, 0.1, (count, len(p0)))
    need = 1.03 * p.sum(axis=1, keepdims=True)  # 3 % for the losses
    g = most * rng.uniform(0.2, 1.0, (count, len(most)))  # who runs how much
    g *= need / g.sum(axis=1, keepdims=True)
    while (g > most + 1e-9).any():  # what is over a limit goes to the others
        g = np.minimum(g, most)
        room = most - g
        g += room * (need - g.sum(axis=1, keepdims=True)) / room.sum(axis=1, keepdims=True)
    return {"load_p_mw": p, "load_q_mvar": q, "generator_p_mw": g}
```

Two choices matter here. Loads rise and fall together during a day, so a common factor belongs in the sample; with
only independent noise, the total hardly changes. And the generation has to follow the load. If it stays as it is in the file, the
slack bus takes up the whole difference, and the model learns a network that does not exist.

## Solve them together

```python
rng = np.random.default_rng(2026)
inputs = sample(100_000, rng)
start = time.perf_counter()
batch = openflux.solve_scenarios(net, **inputs)
print(f"{len(batch):,} power flows in {time.perf_counter() - start:.1f} s, {batch.converged.mean():.1%} with a solution")
print(batch.vm_pu.shape, batch.va_deg.shape, batch.loading_percent.shape)
print("highest loading, 5th, 50th and 95th percentile:", np.percentile(batch.max_loading_percent, [5, 50, 95]).round(), "%")
```

```text
100,000 power flows in 3.5 s, 100.0% with a solution
(100000, 118) (100000, 118) (100000, 186)
highest loading, 5th, 50th and 95th percentile: [ 69. 103. 149.] %
```

This is on a desktop processor with six cores (Intel i5-8400). Half of the samples have an overloaded line. That is
useful for a model that has to recognise one, and wrong for a picture of normal operation. Look at this distribution before training,
and choose the ranges for the purpose.

## Other topologies

A model that has only seen one topology does not know what a line is. So take every line out in turn, except those
that would cut off a part of the network, with 500 new operating points each:

```python
from openflux.matrices import lodf

cuts_off = np.isnan(lodf(net)).any(axis=0)
start = time.perf_counter()
parts = []
for k in np.flatnonzero(~cuts_off):
    branches = [b | {"in_service": b["in_service"] and i != k} for i, b in enumerate(document["branches"])]
    variant = openflux.Network.from_dict(document | {"branches": branches})
    x = sample(500, rng)
    result = openflux.solve_scenarios(variant, **x)
    parts.append((variant, x, result))
    if not result.converged.all():
        out = document["branches"][k]
        print(f"without line {out['from']}-{out['to']}: {(~result.converged).sum()} samples have no solution")

solved = np.concatenate([b.converged for *_, b in parts])
print(f"{len(parts)} topologies, {len(solved):,} samples in {time.perf_counter() - start:.1f} s")
```

```text
without line 65-68: 10 samples have no solution
177 topologies, 88,500 samples in 3.2 s
```

Leave the samples without a solution out of the training, but write down how many there are and where. They are not
spread at random: here all of them belong to the outage of one line. A dataset that drops them silently looks safer
than the network is.

### Random outages in every sample

One line out at a time is the usual test. To train on, a different set of outages in every sample is better, and that
takes one call. Every branch gets two states to choose from, as it is and out of service, and a table says which one
applies:

```python
count = len(document["branches"])
states = {k: [{}, {"in_service": False}] for k in range(count)}
out = (rng.random((100_000, count)) < 1.5 / count).astype(int)     # 1.5 lines on average
start = time.perf_counter()
mixed = openflux.solve_scenarios(net, **sample(100_000, rng), branch_options=states, branch_choice=out)
seconds = time.perf_counter() - start
print(f"{len(np.unique(out, axis=0)):,} topologies, {len(mixed):,} samples in {seconds:.1f} s")
print({str(name): int(n) for name, n in zip(*np.unique(mixed.status, return_counts=True))})
```

```text
32,365 topologies, 100,000 samples in 6.1 s
{'converged': 98791, 'diverged': 16, 'invalid_network': 1170, 'not_converged': 23}
```

`invalid_network` means that the outages cut off a part without a plant that holds the voltage.

## Check every sample

A solution is right if at every bus the power that the voltages give is the power that was asked for. That check does
not need the solver, only the [Y-bus matrix](/learn/guides/y-bus-python):

```python
from openflux.matrices import admittance

position = {bus["id"]: i for i, bus in enumerate(document["buses"])}
no_plant = np.array([bus["kind"] == "pq" for bus in document["buses"]])

def at_buses(rows, table):
    """Sums per bus of a table with a column per load or generator."""
    out = np.zeros((len(table), len(position)))
    np.add.at(out.T, [position[row["bus"]] for row in rows], table.T)
    return out

def mismatch(network, x, vm, va):
    """Largest error in the power at a bus without a generator, in MVA, per sample."""
    v = vm * np.exp(1j * np.radians(va))
    power = v * np.conj((admittance(network).bus @ v.T).T) * net.base_mva
    asked = -at_buses(loads, x["load_p_mw"]) - 1j * at_buses(loads, x["load_q_mvar"])
    return abs(power - asked)[:, no_plant].max(axis=1)

vm, va = batch.vm_pu, batch.va_deg
print(f"float64: at most {mismatch(net, inputs, vm, va).max():.0e} MVA")
rounded = [table.astype("float32").astype(float) for table in (vm, va)]
print(f"float32: at most {mismatch(net, inputs, *rounded).max():.0e} MVA")
```

```text
float64: at most 1e-06 MVA
float32: at most 2e-03 MVA
```

Stored as `float32`, the usual type for training, the voltages agree with the loads to within 2 kVA. That is also
the floor for a loss function with the power balance in it: below that, it measures the rounding.

## Two baselines

Before a neural network, try what costs nothing. The first is a linear fit from the power at the buses to the
angles. The second is the DC power flow, which has no training at all and knows the topology:

```python
def features(x):
    p = at_buses(plants, x["generator_p_mw"]) - at_buses(loads, x["load_p_mw"])
    return np.hstack([p, -at_buses(loads, x["load_q_mvar"]), np.ones((len(p), 1))])

def dc_angles(network, x):
    """DC power flow for all samples at once, in degrees."""
    b = np.zeros((len(position), len(position)))
    for branch in network.to_dict()["branches"]:
        if branch["in_service"]:
            i, j = position[branch["from"]], position[branch["to"]]
            y = 1 / (branch["x_pu"] * branch.get("tap_ratio", 1.0))
            b[[i, j], [i, j]] += y
            b[[i, j], [j, i]] -= y
    slack = next(i for i, bus in enumerate(document["buses"]) if bus["kind"] == "slack")
    free = np.arange(len(position)) != slack
    p = features(x)[:, : len(position)] / net.base_mva
    angles = np.zeros_like(p)
    angles[:, free] = np.degrees(np.linalg.solve(b[np.ix_(free, free)], p[:, free].T).T)
    return angles

def error(angles, truth):
    return f"{np.sqrt(np.nanmean((angles - truth) ** 2)):.2f}"

train, test = slice(0, 50_000), slice(50_000, None)
fit = np.linalg.lstsq(features(inputs)[train], va[train], rcond=None)[0]
other = np.concatenate([b.va_deg for *_, b in parts])

print("root-mean-square error of the angles, degrees   linear fit   DC power flow")
print("same topology, new samples                     ",
      f"{error((features(inputs) @ fit)[test], va[test]):>10} {error(dc_angles(net, inputs)[test], va[test]):>15}")
print("one line out                                   ",
      f"{error(np.concatenate([features(x) @ fit for _, x, _ in parts]), other):>10}",
      f"{error(np.concatenate([dc_angles(n, x) for n, x, _ in parts]), other):>15}")
print(f"for comparison, always the mean angle: {error(va[train].mean(axis=0), va[test])}")
```

```text
root-mean-square error of the angles, degrees   linear fit   DC power flow
same topology, new samples                            0.29            3.21
one line out                                          2.16            3.44
for comparison, always the mean angle: 8.54
```

The linear fit is hard to beat on the topology it was trained on. With one line out, its error is seven times as large,
because nothing in its input says that a line is missing. The DC power flow hardly notices the difference. So a result on
random samples of one topology says little; report the error for topologies that were not in the training set.
Split by topology for that, not by sample: otherwise every line outage is in both sets.

## Store it

For a graph network, the topology is a list of edges. Write down what somebody needs to make the same data again as well:

```python
import json

n, x, b = parts[0]
branches = [branch for branch in n.to_dict()["branches"] if branch["in_service"]]
edges = np.array([[position[branch["from"]], position[branch["to"]]] for branch in branches]).T
values = np.array([[branch[c] for c in ("r_pu", "x_pu", "b_pu", "tap_ratio")] for branch in branches])
nodes = np.stack([features(x)[:, : len(position)], -at_buses(loads, x["load_q_mvar"])], axis=2)
targets = np.stack([b.vm_pu, b.va_deg], axis=2)

np.savez_compressed(
    "topology-0.npz",
    edge_index=edges, edge_attr=values.astype("float32"), x=nodes.astype("float32"), y=targets.astype("float32"),
    converged=b.converged,
    about=json.dumps({"network": "PGLib-OPF case118_ieee", "openflux": openflux.__version__, "seed": 2026}),
)
print("edges", edges.shape, "edge features", values.shape, "nodes", nodes.shape, "targets", targets.shape)
```

```text
edges (2, 185) edge features (185, 4) nodes (500, 118, 2) targets (500, 118, 2)
```

These are the shapes that PyTorch Geometric uses for one graph: `Data(x=x[i], edge_index=edge_index, edge_attr=edge_attr,
y=y[i])` is sample `i`. Its edges have a direction, so add every branch a second time the other way round. Where a transformer
has a tap ratio other than 1, the two directions are not the same: the tap is at the from bus.

## What to look out for

- **What is an input?** At a bus with a plant, the voltage is given and the reactive power follows; at the slack bus the
  voltage and angle. Give a model the type of every bus and the voltage set points. In this data the set points are always
  the same. To vary them, pass a table as `generator_vm_pu`.
- **Reactive limits** of the plants are not enforced here. With `enforce_q_limits=True` some buses lose their voltage
  control, which is a jump in the data that a model finds hard.
- **Compare times honestly.** A power flow of this network takes about 0.03 ms per sample when many are solved together. A
  speed-up over a loop in Python that solves one at a time says little.
- **Realistic load.** Independent factors are fine to train on. To test, use time series of a real or synthetic year, as in
  [N-1 for every hour of a year](/learn/guides/n-1-every-hour).
- **Licence.** The networks of PGLib-OPF are under CC BY 4.0: name the source in the dataset.

Look at published datasets before you make your own: [PFΔ](https://arxiv.org/abs/2510.22048) has 860,000 power flows with
outages and cases close to collapse, and [OPFData](https://arxiv.org/abs/2406.07234) optimal power flows with other
topologies. [gridfm-datakit](https://arxiv.org/abs/2512.14658) is a Python library that makes such data, with
realistic load profiles.

What the solver does and how it is checked is on the [validation page](/trust/validation); the [Newton-Raphson guide](/learn/guides/newton-raphson-python)
explains the method, and [DC power flow in Python](/learn/guides/dc-power-flow-python) the second baseline.

::tool[Change the loads of the 118-bus network and watch the solution]{href="/engineer/grid?case=pglib_case118_ieee"}
