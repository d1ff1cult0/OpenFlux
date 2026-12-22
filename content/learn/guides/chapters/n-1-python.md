# N-1 contingency analysis in Python

Take every branch out of service in turn, solve a power flow for each, and compare
the results with the limits. With OpenFlux that is one call, `openflux.screen`. It
solves the full AC equations for every outage. This guide starts from a pandapower
net; a MATPOWER or PSS/E file works the same with `openflux.load("mygrid.m")`.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.1.0
pip install "pandapower==3.5.6"
```

## Screen every outage

```python
import openflux
import pandapower.networks as pn
from openflux.pandapower import from_pandapower

grid = pn.case39()                     # New England, 39 buses
case = from_pandapower(grid)

n1 = openflux.screen(case.network)
print(n1.summary)
```

```text
{'outages': 46, 'secure': 29, 'with_new_violations': 17, 'with_lost_load': 0, 'without_solution': 0}
```

An outage is *secure* if the power flow converges, no limit is newly violated and no
load is cut off. Violations that the network already had before the outage do not
count against it. This network has one: `n1.base["voltage_violations"]` is 1.

## Which outages are the worst?

`by_severity` puts outages without a solution first, then those with the most new
violations. `outages` fits in a pandas table:

```python
import pandas as pd

table = pd.DataFrame(n1.outages).loc[n1.by_severity[:5]]
columns = ["branches", "max_loading_percent", "new_overloads", "new_voltage_violations"]
print(table[columns].round(1).to_string(index=False))
```

```text
branches  max_loading_percent  new_overloads  new_voltage_violations
   (31,)                109.6              2                       3
   (26,)                161.8              3                       0
   (36,)                152.0              3                       0
   (11,)                106.7              3                       0
   (17,)                133.5              2                       0
```

Branches count from 0. For a pandapower net the lines come first and the transformers
after them, each in the order of their table, so a number leads back to the element:

```python
def element(k):
    lines = len(grid.line)
    return f"line {grid.line.index[k]}" if k < lines else f"trafo {grid.trafo.index[k - lines]}"

for row in table.itertuples():
    print(f"{element(row.branches[0])} out: {row.max_loading_percent:.0f} % on {element(row.max_loading_branch)}")
```

```text
line 31 out: 110 % on line 2
line 26 out: 162 % on line 28
trafo 1 out: 152 % on line 2
line 11 out: 107 % on line 17
line 17 out: 133 % on line 11
```

## Voltages and loadings of each outage

`screen` gives counts and extremes. For the values themselves use `solve_outages`,
for all outages or for a list. A tuple holds branches that fail together:

```python
some = openflux.solve_outages(case.network, [26, 36, (26, 28)])
print(some.status)
print(some.vm_pu.shape, some.loading_percent.shape)
print(some.max_loading_percent.round(1))
```

```text
['converged' 'converged' 'converged']
(3, 39) (3, 46)
[161.8 152.  114.8]
```

The arrays have a row per outage. Rows without a solution are NaN, and `status` says
why. `screen(net, pairs=True)` tries every pair of branches (N-2).

## Short-time ratings

Many operators accept a higher loading for a short time after an outage. Say that 120 %
of the rating is allowed until the operator has acted (`overload_percent` is available
from version 0.2):

```python
short = openflux.screen(case.network, overload_percent=120)
print(short.summary["secure"], "of", short.summary["outages"], "outages secure")
```

```text
37 of 46 outages secure
```

That is 8 more than with the normal rating. In the browser the same limit is a
setting of the Simulation lab.

::tool[Screen the IEEE 118-bus network in the browser]{href="/engineer/lab?case=pglib_case118_ieee&experiment=n-1&method=ac&balance=1&run=1"}

## Limits of the method

- The result is the steady state after the outage: no transients, no protection, no
  remedial actions. The slack bus supplies any change in losses.
- By default only branches are taken out. From version 0.2,
  `openflux.screen(case.network, "generators")` takes out every generator, `"all"` both.
  In version 0.1.0, set `in_service` to `False` in `network.to_dict()["generators"]` and
  solve again.
- Reactive limits of generators are ignored unless you pass `enforce_q_limits=True`.
- Loadings are apparent power against a rating in MVA. pandapower divides currents by
  `max_i_ka`, so its percentages differ where the voltage is not 1 pu.
  `case.solve().res_line` gives a single power flow in pandapower's own terms.
- `case.notes` lists what the import represents differently. Elements it cannot
  represent, such as DC lines modelled as `line_dc`, raise an error.
- A branch without a rating never counts as overloaded. Check that your net has
  realistic values in `max_i_ka`.

Why N-1 is the usual criterion is in the lesson
[Security and voltage collapse](/learn/power-flow-fundamentals/security); the faster,
linear way is in the guide on [PTDF and LODF matrices](/learn/guides/ptdf-lodf-python).
