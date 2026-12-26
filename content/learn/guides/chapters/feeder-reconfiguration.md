# Feeder reconfiguration: solve all 50,751 radial layouts of the 33-bus network

A distribution feeder is built as a mesh and operated as a tree: some switches stay
open so that every load has one path to the substation. Which ones to open decides
the losses. The 33-bus network of Baran and Wu is the usual test case, and most
papers search it with a heuristic. It is small enough to try everything: 37
branches, five of them open, and 50,751 ways that leave a tree. Solving them all takes
less than a second.

![Histogram of the losses of the 44,679 radial layouts that have a solution. The most common losses are 180 to 200 kW and half of the layouts lose more than 371 kW. The network as published has 202.7 kW, the best layout 139.6 kW.](feeder-losses.svg "Losses of the radial layouts of the 33-bus network, in steps of 20 kW. The 3,757 layouts above 1,000 kW are not shown. Computed with OpenFlux.")

The same study is a notebook, with a plot of losses against voltage. It runs in
[Google Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/feeder-reconfiguration.ipynb) without installing anything.

## Read the network

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
curl -O https://raw.githubusercontent.com/MATPOWER/matpower/master/data/case33bw.m
```

You need version 0.2 or later: this file gives its loads in kW and its impedances in ohm and
[converts them at the end](/learn/guides/matpower-without-matlab).

```python
import openflux

case = openflux.load("case33bw.m")
now = openflux.solve(case)
print(f"{1000 * now.summary['branch_losses_mw']:.2f} kW, "
      f"lowest voltage {now.summary['vm_min_pu']:.4f} pu")
```

```text
202.68 kW, lowest voltage 0.9131 pu
```

The open branches of the published layout are 33 to 37. Close them all, so that every
layout is an outage of five branches:

```python
document = case.to_dict()
for branch in document["branches"]:
    branch["in_service"] = True
meshed = openflux.Network.from_dict(document)
```

## List the trees

Opening five branches leaves 32 for 33 buses. That is a tree exactly when no branch closes a
loop, which a union-find detects:

```python
from itertools import combinations

ends = [(b["from"] - 1, b["to"] - 1) for b in document["branches"]]

def is_tree(opened):
    parent = list(range(33))
    def root(bus):
        while parent[bus] != bus:
            bus = parent[bus]
        return bus
    for k, (a, b) in enumerate(ends):
        if k not in opened:
            a, b = root(a), root(b)
            if a == b:
                return False
            parent[a] = b
    return True

trees = [opened for opened in combinations(range(37), 5) if is_tree(opened)]
print(f"{len(trees):,} radial layouts")
```

```text
50,751 radial layouts
```

Kirchhoff's matrix tree theorem gives the same number: the determinant of the graph Laplacian
without one row and column.

## Solve them all

`solve_outages` runs a full AC power flow for every set of branches, on all cores.

```python
import numpy as np

result = openflux.solve_outages(meshed, trees, outputs=["vm_pu", "p_from_mw", "p_to_mw"])
losses = 1000 * np.nansum(result.p_from_mw + result.p_to_mw, axis=1)
losses[~result.converged] = np.inf
lowest = result.vm_pu.min(axis=1)

print(f"{result.converged.sum():,} have a solution")
for i in np.argsort(losses)[:5]:
    print([k + 1 for k in trees[i]], f"{losses[i]:.2f} kW, lowest voltage {lowest[i]:.4f} pu")
```

```text
44,679 have a solution
[7, 9, 14, 32, 37] 139.55 kW, lowest voltage 0.9378 pu
[7, 9, 14, 28, 32] 139.98 kW, lowest voltage 0.9413 pu
[7, 10, 14, 32, 37] 140.28 kW, lowest voltage 0.9378 pu
[7, 10, 14, 28, 32] 140.71 kW, lowest voltage 0.9413 pu
[7, 11, 14, 32, 37] 141.20 kW, lowest voltage 0.9378 pu
```

On a desktop with six cores (Intel i5-8400), listing the trees took 2.8 seconds and solving them
0.6 seconds.

Opening 7, 9, 14, 32 and 37 saves 31 % of the losses. Because every layout was tried, this is the
optimum for this load, not just the best one found. Published searches end at the same five
branches, [this genetic algorithm](https://arxiv.org/abs/2008.07908) for example. The second best loses 0.4 kW more
and has the highest lowest voltage of all layouts, 0.9413 pu.

## What the 6,072 others mean

They have no solution at full load: the feeder is so long that the voltage collapses first. You can check
that with the [maximum loading](/learn/guides/pv-curve) of the same layout at a tenth
of the load. For all but one of them the load can grow to less than its full value. The last one ends at the
full load to six decimals, so its power flow sits on the nose itself.

## Before you use this

- The loads are fixed in active and reactive power, and it is one moment. Over a year another layout can
  be better; compare the best few with [`solve_profile`](/engineer/install).
- The case has no branch ratings, so nothing here checks currents.
- The count grows fast with the size of the network. Beyond a few loops, solve only the
  layouts your own search proposes; `solve_outages` takes any list.

Where a generator on this feeder saves the most is in
[Distributed generation on the 33-bus feeder](/learn/guides/distributed-generation-33-bus).

To write a load flow for one such layout yourself, see
[Backward/forward sweep load flow in Python](/learn/guides/backward-forward-sweep).

To check the numbers, 40 random layouts were solved with PYPOWER too. The voltages differ by
less than 1e-8 pu and the losses by less than 0.0001 kW.

The network is from M. E. Baran and F. F. Wu, *Network reconfiguration in distribution systems
for loss reduction and load balancing*, IEEE Transactions on Power Delivery 4(2), 1989,
as distributed with MATPOWER.
