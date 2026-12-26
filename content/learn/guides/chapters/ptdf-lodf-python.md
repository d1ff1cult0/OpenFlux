# PTDF and LODF matrices in Python

`openflux.matrices` has a function for each. A *power transfer distribution factor*
(PTDF) is the change of the flow on a branch per MW that enters at a bus and leaves
at the slack bus. A *line outage distribution factor* (LODF) is the share of the flow
of a branch that moves to another branch when it trips. Both come from the linear
(DC) power flow. For a small network, the [calculator](/engineer/ptdf-lodf) shows both in the browser.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
```

```python
import numpy as np
import openflux
from openflux.matrices import lodf, ptdf

net = openflux.load("example:ieee118")  # or your own file
net = openflux.balance(net)            # the set points in this file do not cover the load

transfer = ptdf(net)                   # branches x buses
outage = lodf(net)                     # branches x branches; column o: branch o is out
print(transfer.shape, outage.shape)
```

```text
(186, 118) (186, 186)
```

Rows and columns are in network order and count from 0. A column of `lodf` is NaN where
the outage cuts buses off, because no factor exists there.

## Use them

Flows after the outage of a branch, and the effect of a transfer between two buses:

```python
base = openflux.solve(net)
flow = base.branches["p_from_mw"]
after = flow + outage[:, 7] * flow[7]             # every flow after branch 7 trips

bus = {number: i for i, number in enumerate(base.buses["id"])}
share = transfer[:, bus[26]] - transfer[:, bus[59]]   # per MW sent from bus 26 to bus 59
k = np.abs(share).argmax()
print(f"branch {base.branches['from'][k]}-{base.branches['to'][k]}: {share[k]:+.3f} MW per MW")
```

```text
branch 26-30: +0.586 MW per MW
```

## How far off is the linear estimate?

Compare it with a full AC power flow for every single outage of the same network:

```python
full = openflux.solve_outages(net, outputs=["p_from_mw", "loading_percent"])
kept = np.flatnonzero(~np.isnan(outage).any(axis=0) & full.converged)
estimate = flow[:, None] + outage[:, kept] * flow[kept]
others = np.arange(len(flow))[:, None] != kept        # not the branch that is out
error = np.abs(estimate - full.p_from_mw[kept].T)[others]

print(f"{len(kept)} of {len(flow)} outages compared")
print(f"median {np.median(error):.3f} MW, 99th percentile {np.percentile(error, 99):.1f} MW, largest {error.max():.1f} MW")
```

```text
177 of 186 outages compared
median 0.005 MW, 99th percentile 1.9 MW, largest 38.4 MW
```

The median is flattering: most outages hardly touch most branches. What matters is
whether the estimate finds the outages that overload something. The factors give MW and
ratings are in MVA, so the reactive flow of the base case is kept:

```python
rating = np.array([branch["rate_a_mva"] for branch in net.to_dict()["branches"]])[:, None]
q = np.maximum(abs(base.branches["q_from_mvar"]), abs(base.branches["q_to_mvar"]))[:, None]
guess = np.where(others, 100 * np.hypot(estimate, q) / rating, 0)
exact = np.where(others, full.loading_percent[kept].T, 0)
raised = guess > base.branches["loading_percent"][:, None] + 0.5   # by the outage

overloads = (exact > 100).any(axis=0)
print(overloads.sum(), "outages overload a branch")
for level in (100, 99, 98):
    flagged = (raised & (guess > level)).any(axis=0)
    print(f"flag above {level} %: {flagged.sum()} flagged, {(overloads & ~flagged).sum()} missed")
```

```text
29 outages overload a branch
flag above 100 %: 29 flagged, 6 missed
flag above 99 %: 51 flagged, 3 missed
flag above 98 %: 167 flagged, 0 missed
```

At 100 % the factors miss 6 of the 29 outages that overload a branch. In the
AC solution the highest loadings after those six are 100.8 to 101.9 %. A lower threshold catches
them, at the price of checking nearly every outage. This network is at 96.8 % of a rating before any
outage; one with more room has fewer such cases.

The notebook
[linear-factors.ipynb](https://github.com/d1ff1cult0/OpenFlux/blob/main/examples/linear-factors.ipynb)
has the plots, and a transfer limit computed both ways: 201 MW from the factors, and a
first overload at 205 MW in AC steps of 5 MW.

## When to use which

How far the DC power flow itself is from AC, and why, is in
[DC power flow in Python](/learn/guides/dc-power-flow-python).

- **Factors** for optimization, for very many combinations, or to see why a branch is
  overloaded.
- **Full power flows** for the final word, and whenever voltages count. The factors know
  nothing about voltages, reactive power or losses. For all single outages of a network
  use [`openflux.screen`](/learn/guides/n-1-python).

LODFs of single outages do not add up for two branches that fail together, and they are
only valid for the topology they were computed for. For a slack spread over
several buses, pass weights: `ptdf(net, slack=weights)`.

::tool[Compare DC and AC outages of the 118-bus network in the browser]{href="/engineer/lab?case=pglib_case118_ieee&experiment=n-1&method=dc&balance=1&run=1"}

Where the factors come from is in the lesson
[Security and voltage collapse](/learn/power-flow-fundamentals/security), and the DC
approximation itself in [The power-flow problem](/learn/power-flow-fundamentals/power-flow).
