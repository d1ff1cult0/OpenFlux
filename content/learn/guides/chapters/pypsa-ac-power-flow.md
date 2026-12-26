# AC power flow for many PyPSA snapshots

`n.optimize()` uses a linear network model: no voltages, no reactive power, and no
losses unless you ask for them. An AC power flow of the optimised dispatch shows what
that leaves out. `openflux.pypsa.pf(n)` takes the place of `n.pf()`: it reads the same
set points and controls and fills the same tables, but solves all snapshots together.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
pip install "pypsa==1.4.0"
```

## From an optimised dispatch to a power flow

The example is PyPSA's model of the German transmission grid, 585 buses and 24 hours:

```python
import pypsa
from openflux.pypsa import pf

n = pypsa.examples.scigrid_de()              # PyPSA downloads it
n.optimize(solver_name="highs")
n.optimize.fix_optimal_dispatch()            # optimal dispatch becomes the set points
n.generators["control"] = "PV"               # generators hold the voltage

info = pf(n)
print("all converged:", info["converged"].all(axis=None))
v = n.buses_t.v_mag_pu.to_numpy()
print(f"voltages {v.min():.3f} to {v.max():.3f} pu")
```

```text
all converged: True
voltages 0.994 to 1.005 pu
```

(The log of the solver is left out here.) Setting the control matters. PyPSA's default is
`PQ`: a generator with a fixed reactive power, zero if none is given. In this network the
power flow then has no solution, neither here nor in `n.pf()`.

## Look where the losses go

```python
def report(name):
    extra = (n.generators_t.p - n.generators_t.p_set).abs().max().max()
    s = (n.lines_t.p0**2 + n.lines_t.q0**2) ** 0.5
    loading = (100 * s / n.lines.s_nom).max().max()
    print(f"{name}: up to {extra:.0f} MW more than planned, highest loading {loading:.0f} %")

report("slack generator")
pf(n, distribute_slack=True)
report("all generators")
```

```text
slack generator: up to 1961 MW more than planned, highest loading 177 %
all generators: up to 98 MW more than planned, highest loading 110 %
```

The optimisation kept every line at or below 100 %, but it knew no losses. They reach
1,961 MW, 4.3 % of the load at most. With a single slack bus one generator supplies all of
them, and the only two lines at its bus both reach about 176.5 %. That says something about
the method, not about the grid. With `distribute_slack=True` the generators share the losses in
proportion to their output ([how that works](/learn/guides/distributed-slack-python)). The 110 % that remains comes from what the linear model
leaves out: losses, reactive power and voltages. Your numbers may differ a little: several
dispatches have the same lowest cost, and which one you get depends on the solver. With other methods of HiGHS
1.16.1 (another seed, interior point) the 1,961 MW became 1,959 to 1,969 MW, and the loadings stayed the same.

## Outages and other studies for one snapshot

```python
import openflux
from openflux.pypsa import from_pypsa

case = from_pypsa(n, n.snapshots[0])
n1 = openflux.screen(case.network)
print(n1.summary)
```

```text
{'outages': 948, 'secure': 648, 'with_new_violations': 269, 'with_lost_load': 0, 'with_missing_generation': 52, 'without_solution': 0}
```

The 52 outages without enough generation separate a part of the network, most often a bus
at the end of a line, whose own wind and solar power at this hour cannot supply its load.

`from_pypsa` takes the set points of the snapshot, with a single slack bus. `case.branches`
names the PyPSA line or transformer of every branch, and `case.notes` says what is
represented differently. See [N-1 contingency analysis in Python](/learn/guides/n-1-python).

To screen all snapshots at once, with the losses shared and the names of PyPSA in the result, use
`openflux.pypsa.screen(n)`: [Is 70 % line loading N-1 secure?](/learn/guides/pypsa-n-1)

## How fast is it?

Measured on the same network with made-up seasonal variation, in seconds:

| | 168 hours | 744 hours |
|:--|--:|--:|
| `openflux.pypsa.pf(n)` | 0.30 | 0.73 |
| `n.pf()` | 3.1 | 12.2 |
| `openflux.pypsa.pf(n, distribute_slack=True)` | 0.45 | 1.16 |
| `n.pf(distribute_slack=True)` | 11.9 | 46.2 |

Median of three runs with version 0.1.0 on an Intel i5-8400, 6 cores, PyPSA 1.4.0. The script is
[pypsa_series.py](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/benchmarks/pypsa_series.py);
run it on your own machine.

## What is supported

Line and transformer types, both transformer models, taps on either side, shunts, storage
units, stores, links, and several AC sub-networks. The tests compare every result table
with `n.pf()`.

These raise a `ValueError`, before any result in `n` is changed:

- a sub-network that is not AC, such as the DC lines in `pypsa.examples.ac_dc_meshed()`;
  links are fine;
- `Process` components;
- stochastic networks: select one scenario first;
- `slack_weights` as a table; use `"p_set"`, `"p_nom"` or `"p_nom_opt"`;
- slack weights that are all zero.

Three things differ from `n.pf()`: a snapshot without a solution is NaN instead of the last
iterate, inactive generators take no part in a distributed slack, and set points that are
not given count as zero. So check `info["converged"]` for every snapshot.

Neither function enforces the reactive limits of generators, so check
`n.generators_t.q` against what your units can deliver.

To see a series of power flows in the browser, with a load profile instead of a PyPSA
network, use the Simulation lab. The lesson
[A year of operation](/learn/power-flow-fundamentals/year-of-operation) explains how to
read such results.

::tool[Solve a year of hours in the Simulation lab]{href="/engineer/lab?case=pglib_case14_ieee&experiment=load-profile&generation=follows&run=1"}
