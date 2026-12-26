# PV hosting capacity with thousands of random build-outs

How much solar power fits on a distribution grid before a limit is violated? It depends on
where the plants are built, and nobody knows that in advance. The usual answer is a Monte
Carlo study: add plants at random places until the first violation, note the total, and start again.

pandapower has a well-known
[tutorial](https://github.com/e2nIEE/pandapower/blob/develop/tutorials/hosting_capacity.ipynb)
on this, with 50 random build-outs. This guide does the same study with 10,000 in half a minute, and shows
why 50 are not enough.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.19.0
pip install "pandapower==3.5.6"
```

## Many build-outs at once

The network and the limits are those of the tutorial: 179 buses around two 110/20 kV
transformers, with at most 50 % loading for lines and transformers, because the rings have to
take over from each other, and at most 1.04 pu.

`run_timeseries` solves a power flow per row of a table, in parallel. The rows need not be time
steps: here every row is a build-out, with a column per possible place. So start with a plant
of 0 MW at every bus with a load, and write a function that says which limit each row
violates:

```python
import numpy as np
import pandapower
import pandapower.networks
import pandas as pd
from openflux.pandapower import run_timeseries

net = pandapower.networks.mv_oberrhein(scenario="generation")
places = net.load.bus.to_numpy()
plants = pandapower.create_sgens(net, places, p_mw=0.0)

def violation(mw, transformer=50, power_factor=1.0):
    """The first limit that each row of plant sizes violates, or an empty text."""
    q = -np.tan(np.arccos(power_factor)) * mw
    result = run_timeseries(net, {
        ("sgen", "p_mw"): pd.DataFrame(mw, columns=plants),
        ("sgen", "q_mvar"): pd.DataFrame(q, columns=plants),
    })
    found = pd.DataFrame({
        "no solution": ~result.converged,
        "line": result["res_line.loading_percent"].max(axis=1) > 50,
        "transformer": result["res_trafo.loading_percent"].max(axis=1) > transformer,
        "voltage": result["res_bus.vm_pu"].max(axis=1) > 1.04,
    })
    return found.idxmax(axis=1).where(found.any(axis=1), "")
```

Then let all build-outs grow together. In every round, those without a violation get one more
plant of about 0.5 MW at a random place:

```python
def build_out(samples, **options):
    rng = np.random.default_rng(0)
    mw = np.zeros((samples, len(places)))
    reason = pd.Series("", index=range(samples))
    growing = reason.index
    while len(growing):
        reason[growing] = violation(mw[growing], **options).to_numpy()
        growing = reason.index[reason == ""]
        size = rng.normal(0.5, 0.05, len(growing))
        mw[growing, rng.integers(len(places), size=len(growing))] += size
    return mw.sum(axis=1), reason

total, reason = build_out(10_000)
print("lowest, 5 %, median, 95 %, highest:", np.percentile(total, [0, 5, 50, 95, 100]).round(1))
print((100 * reason.value_counts(normalize=True)).round(0).astype(int).to_string())
```

```text
lowest, 5 %, median, 95 %, highest: [ 3.7  7.8 10.6 13.3 14.5]
transformer    76
line           20
voltage         4
```

These are about 220,000 power flows, and take 26 s on a computer with six cores from 2017. The loop of the
tutorial, with `pandapower.runpp`, takes 1.5 s per build-out on the same computer, so four hours for 10,000. With the same
random plants both gave the same total and the same reason in all 50 build-outs that
[this script](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/benchmarks/hosting_capacity.py)
compares.

![A histogram of the installed PV at the first violation in 10,000 build-outs, from 3.7 to 14.5 MW with a peak near 10.5. A line marks 7.8 MW, below which 5 percent end. A band from 6.9 to 8.8 MW shows where samples of 50 put that value.](hosting-capacity-histogram.svg "The installed PV at the first violation in 10,000 random build-outs. The band holds the 5 % value in 95 of 100 studies with only 50 build-outs. Computed with OpenFlux.")

## How many samples are enough?

The hosting capacity is a distribution, and a planner needs its lower end: how much PV is safe
wherever it is built? Take the value below which 5 % of the build-outs end. How well does
a study with 50 of them know it? Draw 50 from the 10,000, many times:

```python
rng = np.random.default_rng(1)
for samples in (50, 500, 5000):
    low = [np.percentile(rng.choice(total, samples), 5) for _ in range(2000)]
    print(f"{samples:5d} build-outs: 5 % value between {np.percentile(low, 2.5):.1f} and {np.percentile(low, 97.5):.1f} MW")
```

```text
   50 build-outs: 5 % value between 6.9 and 8.8 MW
  500 build-outs: 5 % value between 7.5 and 8.1 MW
 5000 build-outs: 5 % value between 7.7 and 7.9 MW
```

With 50, two people with different random numbers can publish values that are almost 2 MW
apart. The median is more forgiving, but that is the capacity that half of all
build-outs do not reach.

## Where does a plant fit?

The other question comes from someone with one roof or field: how large can a single plant be
*here*? That is a search per bus, and all buses can be searched together. Row $i$ has
one plant, at place $i$; each round halves the interval:

```python
fits, too_much = np.zeros(len(places)), np.full(len(places), 40.0)
for _ in range(12):
    middle = (fits + too_much) / 2
    ok = (violation(np.diag(middle)) == "").to_numpy()
    fits, too_much = np.where(ok, middle, fits), np.where(ok, too_much, middle)

largest = pd.DataFrame({"mw": fits, "limit": violation(np.diag(too_much)).to_numpy()}, index=places)
print(largest.sort_values("mw").iloc[[0, 1, -2, -1]].round(2).to_string())
print(largest.groupby("limit").mw.agg(["count", "min", "max"]).round(1).to_string())
```

```text
       mw        limit
147  1.94      voltage
149  1.96      voltage
73   7.48  transformer
80   7.52  transformer
             count  min  max
limit                       
line           103  3.2  6.2
transformer      6  6.2  7.5
voltage         38  1.9  5.5
```

![A map of the network with its two substations. The largest single plant is shown by colour at every bus: up to 7.5 MW close to a substation and about 2 MW at the far ends of the feeders.](hosting-capacity-map.svg "The largest single plant at every bus, on top of the generation that is there. Dotted lines are open. Computed with OpenFlux.")

Next to a substation the transformer is the limit, further out a line, and at the far ends
the voltage.

## What would help?

With a study that takes seconds, measures can be compared. Two examples: the plants take in reactive
power at a power factor of 0.95, which lowers the voltage, or the transformers may be loaded to 60 %:

```python
for name, options in {
    "as it is": {},
    "power factor 0.95": {"power_factor": 0.95},
    "transformers to 60 %": {"transformer": 60},
}.items():
    capacity, reason = build_out(2_000, **options)
    share = (100 * reason.value_counts(normalize=True)).round(0).astype(int).to_dict()
    print(f"{name:21s} 5 %: {np.percentile(capacity, 5):4.1f} MW   median: {np.median(capacity):4.1f} MW   {share}")
```

```text
as it is              5 %:  7.9 MW   median: 10.6 MW   {'transformer': 76, 'line': 21, 'voltage': 3}
power factor 0.95     5 %:  7.8 MW   median: 10.4 MW   {'transformer': 76, 'line': 24}
transformers to 60 %  5 %:  8.7 MW   median: 13.2 MW   {'line': 59, 'transformer': 33, 'voltage': 8}
```

Reactive power takes the voltage out of the list, and gains nothing: the extra current fills the lines
and transformers sooner. Loading the transformers further raises the median by a quarter but the 5 % value by
much less, because then a line is the limit. That is hard to see in one worst-case power flow.

## Limits of the method

- One operating point stands for the worst case: the load and the generation of the network's
  `"generation"` scenario. A plant that violates a limit there may do so for only a few hours a
  year. With profiles you can [count those hours](/learn/guides/pandapower-time-series).
- Every place is equally likely, and every plant has about the same size. Real plants follow roofs, land
  and money. Give `rng.choice` your own probabilities.
- The first violation ends a build-out. In practice an operator would first change a tap or a set point.
- Nothing here says that the network survives an outage. The 50 % limit stands in for that;
  [N-1 for every hour](/learn/guides/n-1-every-hour) shows how to calculate it, and
  [connection capacity](/learn/guides/connection-capacity) what one plant may be with it.
- Why some places fill up first, and what reactive power can do about it, is in
  [voltage sensitivity](/learn/guides/voltage-sensitivity-python).

The network is `mv_oberrhein` from pandapower, a generic network based on open data. The method follows the tutorial by
the pandapower developers, which also names refinements.
