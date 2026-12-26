# N-1 contingency analysis in Python

Take every branch out of service in turn, solve a power flow for each, and compare
the results with the limits. With OpenFlux that is one call. It solves the full AC
equations for every outage, and for a pandapower net it answers with the names of its
own lines and transformers.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
pip install "pandapower==3.5.6"
```

## Screen every outage

```python
import pandapower.networks as pn
from openflux.pandapower import from_pandapower

grid = pn.case39()                     # New England, 39 buses
case = from_pandapower(grid)

table = case.screen()
n1 = table.attrs["result"]
print(n1.summary)
```

```text
{'outages': 46, 'secure': 29, 'with_new_violations': 17, 'with_lost_load': 0, 'with_missing_generation': 1, 'without_solution': 0}
```

An outage is *secure* if

- the power flow converges and no load is cut off,
- no branch becomes overloaded, and no voltage leaves its limits,
- no branch that was already overloaded gets more than 5 percentage points worse,
- the generators that remain can supply the load within their limits.

Violations that the network has without any outage do not count against an outage. This
network has one: `n1.base["voltage_violations"]` is 1.

## Which outages are the worst?

The table is a pandas `DataFrame` with a row per outage. `by_severity` puts outages
without a solution first, then those with the most violations:

```python
columns = ["outage", "max_loading_percent", "overloads", "new_voltage_violations"]
print(table.loc[n1.by_severity[:5], columns].round(1).to_string(index=False))
```

```text
 outage  max_loading_percent                 overloads  new_voltage_violations
line 31                106.3                    line 2                       3
line 26                157.5 line 28, line 27, line 23                       0
trafo 1                147.1  line 2, line 11, trafo 0                       0
line 11                106.0  line 7, line 17, line 16                       0
line 17                132.5          line 11, line 15                       0
```

`overloads` lists the elements that the outage overloads, the most loaded one first. The
other columns are the lowest voltage with its bus, the load cut off, and the generation
that is missing:

```python
short = table[table.missing_generation_mw > 0]
print(short[["outage", "status", "missing_generation_mw"]].to_string(index=False))
```

```text
 outage    status  missing_generation_mw
trafo 5 converged             176.437151
```

Transformer 5 feeds a corner of the network with a load of 680 MW and one generator of at
most 508 MW. Without it that corner is on its own, 176 MW short with the losses. A plain
power flow hides this, because its slack bus delivers whatever is asked of it.

## Generators

`"generators"` takes out every generator in turn, `"all"` does both. The other generators
take over what is lost, in proportion to the room each has up to its limit:

```python
units = case.screen("generators")
print(units[["outage", "status", "secure", "max_loading_percent", "overloads"]].round(1).to_string(index=False))
```

```text
    outage    status  secure  max_loading_percent       overloads
ext_grid 0 converged   False                131.3 line 2, line 11
     gen 0 converged    True                 84.6                
     gen 1 converged   False                133.6          line 2
     gen 2 converged   False                126.5          line 2
     gen 3 converged   False                113.5          line 2
     gen 4 converged   False                129.6          line 2
     gen 5 converged   False                118.8          line 2
     gen 6 converged    True                 81.3                
     gen 7 converged   False                102.5          line 2
     gen 8  diverged   False                  NaN                
```

Without `gen 8` there is no solution, and pandapower finds none either for the same
redispatch. With `lost_generation="slack"` the slack bus covers it alone, as in a power flow where you
switch the generator off yourself. How much that choice matters is in
[Slack bus and distributed slack](/learn/guides/distributed-slack-python).

## Elements that fail together

A list holds single elements, or lists of elements that go out at the same time, such as
two circuits on one tower:

```python
chosen = case.screen([("line", 26), [("line", 26), ("line", 28)], [("line", 26), ("gen", 1)]])
print(chosen[["outage", "secure", "max_loading_percent"]].round(1).to_string(index=False))
```

```text
           outage  secure  max_loading_percent
          line 26   False                157.5
line 26 + line 28   False                120.6
  line 26 + gen 1   False                165.5
```

`case.screen("pairs")` tries every pair of lines and transformers (N-2).

## Short-time ratings

Many operators accept a higher loading for a short time after an outage. Say that 120 %
of the rating is allowed until the operator has acted:

```python
relaxed = case.screen(overload_percent=120)
print(table.secure.sum(), "secure at 100 %,", relaxed.secure.sum(), "at 120 %")
```

```text
29 secure at 100 %, 36 at 120 %
```

## A MATPOWER or PSS/E file

Without pandapower the same screening is `openflux.screen`. Branches have numbers then,
counted from 0 in the order of the file:

```python
import openflux

net = case.network                     # or openflux.load("mygrid.m")
result = openflux.screen(net)
first = result.by_severity[0]
print(result.outages["branches"][first], result.outages["max_loading_percent"][first].round(1))
```

```text
(31,) 109.6
```

The loading is 109.6 % here and 106.3 % above, because a MATPOWER rating is a power and one of
pandapower a current. `loading="current"` gives the second one.

MATPOWER and PSS/E files can have three ratings for a branch. A holds all the time, and B is often what the branch can carry for
a limited time after an outage. `outage_rating="b"` keeps rating A for the network before the outage and takes B after it. The
24-bus reliability test system has both:

```sh
curl -O https://openflux.eu/cases/pglib_case24_ieee_rts.m
```

```python
rts = openflux.load("pglib_case24_ieee_rts.m")
for rating in ("a", "b"):
    print(rating, openflux.screen(rts, outage_rating=rating).summary["secure"], "of 38 outages are secure")
```

```text
a 22 of 38 outages are secure
b 27 of 38 outages are secure
```

For all voltages and loadings instead of counts and extremes, use `solve_outages`:

```python
some = openflux.solve_outages(net, [26, 36, (26, 28)])
print(some.status)
print(some.vm_pu.shape, some.loading_percent.shape)
```

```text
['converged' 'converged' 'converged']
(3, 39) (3, 46)
```

The arrays have a row per outage. Rows without a solution are NaN, and so are buses that
an outage cuts off.

In the browser the same settings are in the Simulation lab, and an outage opens in the
workbench with a click.

::tool[Screen the IEEE 118-bus network in the browser]{href="/engineer/lab?case=pglib_case118_ieee&experiment=n-1&method=ac&balance=1&run=1"}

## If you already use `run_contingency`

pandapower has a function for N-1 too, `pandapower.contingency.run_contingency`. To keep your code and its
result, import it from here instead:

```python
from openflux.pandapower import run_contingency
```

It takes the same `nminus1_cases`, returns the same dictionary, and fills the same columns, such as
`net.res_line.max_loading_percent` and `cause_index`. On a network of 1,354 buses the loss of 1,076 lines takes
1.2 s instead of 48 s (Intel i5-8400, pandapower 3.5.6).

## Limits of the method

- The result is the steady state after the outage: no transients, no protection, no
  remedial actions. The slack bus supplies any change in losses.
- Security here is about loadings, voltages and supply in the steady state. A secure
  outage can still be unstable.
- Reactive limits of generators are ignored unless you pass `enforce_q_limits=True`. See
  [what that changes, and how to check it](/learn/guides/reactive-limits-python).
- `case.screen` compares currents with `max_i_ka`, as pandapower's `res_line` does.
  `openflux.screen` compares apparent power with a rating in MVA, as MATPOWER does, unless you
  pass `loading="current"`. The two differ where the voltage is not 1 pu: at 0.95 pu a current
  is 5 % higher than the power suggests.
- `case.notes` lists what the import represents differently. A DC line (`dcline`) is two
  generators, as in pandapower. What cannot be represented, such as `line_dc` and converters
  (`vsc`), raises an error.
- A branch without a rating never counts as overloaded, and without any rating there is a
  warning. Check that your net has realistic values in `max_i_ka`.

Why N-1 is the usual criterion is in the lesson
[Security and voltage collapse](/learn/power-flow-fundamentals/security); the faster,
linear way is in the guide on [PTDF and LODF matrices](/learn/guides/ptdf-lodf-python).
