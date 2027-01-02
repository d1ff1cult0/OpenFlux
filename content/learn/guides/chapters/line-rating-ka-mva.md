# Line rating from kA to MVA, and s_nom in PyPSA

Multiply by the voltage and by the square root of 3: a line that can carry $I$ kA in every phase at a line-to-line voltage of $V$ kV has a rating of

$$
S = \sqrt{3}\,V I \quad \text{MVA}
$$

So 0.645 kA at 110 kV is 122.9 MVA. In PyPSA that number is `s_nom`. PyPSA does not calculate it for you, not even for a line with a
standard type, and a mistake in it gives no error. This page shows how to fill it in, when a loading in MVA differs from one in current, and what a wrong
factor does to an N-1 study.

```sh
pip install "pypsa==1.4.0"
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.23.0
```

## Fill in s_nom from a line type

```python
import logging
import warnings
import numpy as np
import pypsa

warnings.simplefilter("ignore")
logging.disable(logging.ERROR)

n = pypsa.Network()
n.add("Bus", ["A", "B"], v_nom=110)
n.add("Line", "A-B", bus0="A", bus1="B", length=40, num_parallel=1, type="243-AL1/39-ST1A 110.0")
n.add("Generator", "grid", bus="A", control="Slack", p_nom=200)
n.add("Load", "town", bus="B", p_set=102, q_set=30)
n.pf()
print("s_nom from PyPSA:", n.lines.s_nom["A-B"], "MVA")

lines = n.lines
kv = lines.bus0.map(n.buses.v_nom)
ka = lines.type.map(n.line_types.i_nom)                      # or your own column
n.lines["s_nom"] = np.sqrt(3) * kv * ka * lines.num_parallel
print("s_nom from the current:", n.lines.s_nom.round(1)["A-B"], "MVA")
```

```text
s_nom from PyPSA: 0.0 MVA
s_nom from the current: 122.9 MVA
```

The type fills in `r`, `x` and `b`, but `s_nom` stays 0. With 0, `n.optimize()` lets no power through the line, and a loading is infinite.

- **The current is per phase.** Do not multiply by 3 as well.
- **`v_nom` is the voltage between two lines**, as in "a 110 kV line". The voltage to earth is 1.73 times lower, and only then is it $S = 3\,V I$.
- **Parallel circuits.** `s_nom` belongs to all circuits of the line together, hence `num_parallel`.
- **Bundles.** The type "Al/St 490/64 4-bundle 380.0" already has the current of four conductors.
- **Transformers** are given in MVA by the maker. No conversion.

## Loading in MVA or in current?

What heats a line is its current. The rating in MVA assumes the nominal voltage. At a lower voltage the same MVA needs more current:

```python
n.generators["v_mag_pu_set"] = 0.95              # a weak grid
n.buses["v_mag_pu_set"] = 0.95
n.pf()

rating = n.lines.s_nom["A-B"]
for bus, p, q in (("A", n.lines_t.p0, n.lines_t.q0), ("B", n.lines_t.p1, n.lines_t.q1)):
    s = np.hypot(p, q)["A-B"].iloc[0]
    v = n.buses_t.v_mag_pu[bus].iloc[0]
    current = s / (np.sqrt(3) * 110 * v)
    print(f"end {bus}: {v:.3f} pu, {100 * s / rating:5.1f} % in MVA, {100 * current / ka['A-B']:5.1f} % in current")
```

```text
end A: 0.950 pu,  96.7 % in MVA, 101.8 % in current
end B: 0.847 pu,  86.5 % in MVA, 102.1 % in current
```

$$
\text{loading in current} = \frac{\text{loading in MVA}}{V \text{ in pu}}
$$

At 1 pu both are the same. Above 1 pu, common in transmission grids, the MVA are on the safe side. Below 1 pu they are not. The programs differ here: pandapower
reports a line by its current, and MATPOWER and PyPSA have limits in MVA. If two programs give the same voltages and other loadings, this is a likely reason. For
an N-1 study in current, use `openflux.pypsa.screen(n, loading="current")`.

## What a wrong factor does to N-1

PyPSA's model of the German grid has the currents of its 852 lines, from SciGRID. The column is called `i_th_max_a`, but the values are in kA:

```python
import openflux.pypsa

n = pypsa.examples.scigrid_de()                  # PyPSA downloads it
n.set_snapshots(n.snapshots[:1])
kv = n.lines.bus0.map(n.buses.v_nom)
right = np.sqrt(3) * kv * n.lines.i_th_max_a
print("largest difference with s_nom:", f"{(right - n.lines.s_nom).abs().max():.0e} MVA")
```

```text
largest difference with s_nom: 4e-09 MVA
```

Now one hour of that grid, dispatched with 30 % margin, tested against the loss of every line and transformer with AC power flows. The dispatch stays the same, and only the
ratings of the lines change:

```python
n.lines.loc[["316", "527", "602"], "s_nom"] = 1200     # as in PyPSA's own example
n.lines["s_max_pu"] = 0.7
n.optimize(solver_name="highs")
n.optimize.fix_optimal_dispatch()
n.generators["control"] = "PV"
right = n.lines.s_nom.copy()

for name, factor in (("sqrt(3) V I", 1), ("V I, root forgotten", 1 / np.sqrt(3)), ("3 V I, root twice", np.sqrt(3))):
    n.lines["s_nom"] = right * factor
    result = openflux.pypsa.screen(n, distribute_slack=True)
    before = result.snapshots.iloc[0]
    bad = (result.outages.new_overloads + result.outages.worse_overloads > 0).sum()
    print(f"{name:20} before: {before.max_loading_percent:4.0f} %, {before.overloads:2} overloads. "
          f"{bad:3} of {len(result.outages)} outages overload a line")
```

```text
sqrt(3) V I          before:   74 %,  0 overloads.  60 of 948 outages overload a line
V I, root forgotten  before:  128 %, 65 overloads. 309 of 948 outages overload a line
3 V I, root twice    before:   54 %,  0 overloads.  12 of 948 outages overload a line
```

A rating that is too low stands out: lines are overloaded before anything fails. A rating that is too high looks fine, even better than the truth, and hides four out of
five insecure outages. So check that side first. Your counts may differ by a few, because several dispatches have the same lowest cost.

## A quick check of your own network

```python
n.lines["s_nom"] = right
print((n.lines.s_nom / n.lines.num_parallel / (np.sqrt(3) * kv)).groupby(kv).median().round(2).to_dict())
```

```text
{220.0: 1.3, 380.0: 2.6}
```

This is the current per circuit in kA, by voltage. For comparison, most overhead lines of 110 kV in PyPSA's list of types have 0.2 to 0.75 kA, and those of 380 kV with four conductors per phase 2.6 to 4 kA.
If yours are 1.7 or 3 times off, look at the root first.

## Read on

[Is 70 % line loading N-1 secure?](/learn/guides/pypsa-n-1) does the same study for a day. [Per unit](/learn/power-flow-fundamentals/per-unit) and
[three-phase power](/learn/power-flow-fundamentals/three-phase) explain where the root comes from. The [line calculator](/engineer/line-parameters) gives R, X and C of
a line from its geometry, and the [line rating calculator](/engineer/line-rating) its kA from the weather.

::tool[Run an N-1 study in the browser]{href="/engineer/lab?case=pglib_case118_ieee&experiment=n-1&method=ac&run=1"}
