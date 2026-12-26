# Is 70 % line loading N-1 secure? AC outages for every PyPSA snapshot

A grid is N-1 secure if it survives the loss of any single line or transformer. Many PyPSA studies
approximate that with one setting, `s_max_pu = 0.7`: no line may carry more than 70 % of its rating,
so that there is room for the flow of a neighbour that fails.

Whether that works for your network can be tested. `openflux.pypsa.screen(n)` takes every line and
transformer out in turn, in every snapshot, and solves an AC power flow for each.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
pip install "pypsa==1.4.0"
```

## Optimise with and without the margin

The example is PyPSA's model of the German transmission grid: 585 buses, 852 lines, 96 transformers and
24 hours. As in PyPSA's own example, three lines get a higher rating first, because the dispatch has no
solution with the margin otherwise.

```python
import pypsa
from openflux.pypsa import screen

def optimised(limit, hours=24):
    n = pypsa.examples.scigrid_de()          # PyPSA downloads it
    n.set_snapshots(n.snapshots[:hours])
    n.lines.loc[["316", "527", "602"], "s_nom"] = 1200
    n.lines["s_max_pu"] = limit
    n.optimize(solver_name="highs")
    return n

def check(n):
    n.optimize.fix_optimal_dispatch()        # the set points of the power flow
    n.generators["control"] = "PV"           # generators hold the voltage
    return screen(n, distribute_slack=True)  # all generators share the losses

def overloading(result):
    return result.outages.query("new_overloads + worse_overloads > 0")

for limit in (1.0, 0.9, 0.8, 0.7):
    n = optimised(limit)
    result = check(n)
    bad = overloading(result)
    print(f"s_max_pu {limit}: cost {n.objective / 1e6:.2f} M, "
          f"{len(bad)} of {len(result.outages)} outages overload a line")
```

```text
s_max_pu 1.0: cost 6.68 M, 6026 of 22752 outages overload a line
s_max_pu 0.9: cost 7.36 M, 3342 of 22752 outages overload a line
s_max_pu 0.8: cost 8.16 M, 2115 of 22752 outages overload a line
s_max_pu 0.7: cost 9.20 M, 1456 of 22752 outages overload a line
```

(The log of the solver is left out here.) The margin helps, and it is not enough. At 70 % the dispatch
costs 38 % more than without a margin, and in this network 1,456 outages, 6 % of all, still overload a line.
Your numbers may differ: several dispatches have the same lowest cost, and which one you get depends on the
solver, its number of threads and the version of linopy, which writes the problem for it. With other methods of HiGHS 1.16.1 (another seed, interior point) the 1,456 outages became 1,405 to 1,456.

All 22,752 power flows of one check take about 4 seconds on an Intel i5-8400 with 6 cores.

## Which outages, and which lines

`result.outages` is a DataFrame with a row per snapshot and outage:

```python
print(bad.max_loading_percent.describe()[["50%", "max"]].round(0).to_dict())
hours = bad.groupby(["component", "name"]).size()
print(hours.sort_values(ascending=False).head(5))
```

```text
{'50%': 122.0, 'max': 374.0}
component  name
Line       11      24
           124     24
           254     24
           309     24
           516     24
dtype: int64
```

These five cause an overload in all 24 hours, so they say more about the grid than about one
dispatch. In this model 109 lines stand for two or more parallel circuits (`n.lines.num_parallel`), and
their outage takes all of them. That is more severe than the loss of one circuit.

The other columns say what else goes wrong: `lost_load_mw`, `missing_generation_mw`,
`voltage_violations`, and `status` if there is no solution. An outage is `secure` if there is none of it.
`result.snapshots` has the counts per hour.

## Let the optimisation know the outages

PyPSA can also optimise with the outages themselves (`optimize_security_constrained`). For all lines,
transformers and hours that problem is very large. The screening makes it smaller: give PyPSA only the
outages that go wrong. One hour as an example:

```python
import pandas as pd

n = optimised(1.0, hours=1)
bad = overloading(check(n)).droplevel("snapshot")
# No dispatch prevents an overload in these four, or helps a part that is cut off.
never = [("Line", "852")] + [("Transformer", t) for t in ("20", "68", "391")]
outages = [o for o in bad.query("islands == 1").index if o not in never]
print(f"{len(bad)} outages overload a line, {len(outages)} of them can be prevented")

def report(name, n):
    cost = n.objective
    rows = check(n).outages.droplevel("snapshot").loc[outages]
    count = (rows.new_overloads + rows.worse_overloads > 0).sum()
    highest = rows.max_loading_percent.max()
    print(f"{name}: cost {cost:,.0f}, {count} of them left, up to {highest:.0f} %")

report("without margin", n)
report("70 % rule", optimised(0.7, hours=1))

n = pypsa.examples.scigrid_de()
n.set_snapshots(n.snapshots[:1])
n.lines.loc[["316", "527", "602"], "s_nom"] = 1200
n.optimize.optimize_security_constrained(
    branch_outages=pd.MultiIndex.from_tuples(outages), solver_name="highs"
)
report("with the outages", n)
```

```text
216 outages overload a line, 185 of them can be prevented
without margin: cost 332,384, 185 of them left, up to 518 %
70 % rule: cost 449,315, 50 of them left, up to 316 %
with the outages: cost 535,195, 30 of them left, up to 110 %
```

Security against these 185 outages costs 61 % more than no security at all, and 19 % more than the rule.
What it buys is in the last column: with the rule one of these outages still loads a line to more than three
times its rating, and now none goes above 110 %.

Those last 10 % are what a linear model leaves out: losses, reactive power and voltages. If your lines can
carry 110 % for a short time, count from there: `screen(n, overload_percent=110)`. Otherwise give the
optimisation a small margin, and check again.

The four outages in `never` were found by trying: with one of them the optimisation is infeasible. It
says so without naming the outage, so if it happens in your network, add the outages in groups and halve
the group that fails.

## What the check assumes

- The limit is `s_nom`; `s_max_pu` only belongs to the optimisation. [How to get `s_nom` from a current in kA](/learn/guides/line-rating-ka-mva).
- With `distribute_slack=True` all generators share the losses before the outage. The slack generator
  covers what the outage itself changes, which is mostly a difference in losses.
- Nobody reacts after the outage: no redispatch, no switching, and links keep their power.
- Reactive limits of generators are not enforced.
- The conductance `g` of a branch, zero for most lines, stays at its buses in an outage.

The tests of OpenFlux take branches out of a small PyPSA network one at a time and compare with
`n.pf()`: loadings, voltages, and the line and bus where they occur are the same.

To choose the outages yourself, give their names: `screen(n, outages=["12", ("Transformer", "20")])`.
For the losses and voltages of the dispatch itself, see
[AC power flow for many PyPSA snapshots](/learn/guides/pypsa-ac-power-flow). What N-1 means, and how operators
use it, is in the lesson [Outages and N-1 security](/learn/power-flow-fundamentals/security).

::tool[Take lines out of the IEEE 118-bus system in the browser]{href="/engineer/lab?case=pglib_case118_ieee&experiment=n-1&method=ac&run=1"}
