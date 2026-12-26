# OpenFlux for Python

The [OpenFlux](https://github.com/d1ff1cult0/OpenFlux) power-flow engine as a
Python package: AC and DC power flow, reactive-limit enforcement, and the
maximum loading of a network with its PV curve. It runs the same Rust code as
the command line, the server and the browser, and returns the same documents.
Every function and class is in the [reference](https://openflux.eu/engineer/python).

```python
import openflux

net = openflux.load("example:ieee118")       # or a MATPOWER, PSS/E RAW or openflux.network JSON file
result = openflux.solve(net)                 # Newton-Raphson; "dc" for the linear model
print(result)                                # the main values
# pglib_opf_case118_ieee: 118 buses, 186 branches, AC power flow, 4 iterations
# load        4242.0 MW
# generation  4486.1 MW, losses 244.1 MW
# voltage     0.954 pu at bus 38 to 1.016 pu at bus 9
# loading     at most 196.7 %, branch 69-77; 10 overloaded
result.converged, result.iterations
result.buses["vm_pu"]                        # NumPy arrays in network order
result.branches["loading_percent"].max()
result.buses.to_pandas()                     # a DataFrame, with the bus numbers as index

limit = openflux.maximum_loading(net)        # continuation power flow
print(limit)
# pglib_opf_case118_ieee: load can grow from 4242.0 to 8666.5 MW (lambda_max 1.0430)
# critical bus 38: from 0.954 to 0.744 pu
limit.lambda_max, limit.critical_bus
limit.curve_load_mw, limit.curve_vm_pu       # the PV curve: (points,), (points, buses)
```

Numbers in this text are for this network, the IEEE 118-bus system of
[PGLib-OPF](https://github.com/power-grid-lib/pglib-opf). `example:ieee14` and
`example:epri39` are part of the package too.

[`examples/python-tour.ipynb`](https://github.com/d1ff1cult0/OpenFlux/blob/main/examples/python-tour.ipynb)
shows outage screening, a year of hourly power flows and a PV curve, with results. It also
[runs in Google Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/python-tour.ipynb), without installing anything.

Every table of a network or a result (`net.branches`, `result.buses`, `n1.outages` below) is a dictionary of NumPy arrays.
Its `to_pandas()` gives a `DataFrame`, and `print(result.buses)` shows it. pandas and Matplotlib are not installed
with the package: `pip install pandas matplotlib`.

```python
import matplotlib.pyplot as plt

branches = result.branches.to_pandas()
branches.nlargest(5, "loading_percent")      # the most loaded branches
branches.to_csv("branches.csv")

curve = limit.to_pandas()                    # the PV curve: a row per point, a column per bus
curve[limit.critical_bus].plot(ylabel="Voltage (pu)")
plt.savefig("pv-curve.png")
```

A network is immutable. To change one, edit its document:

```python
doc = net.to_dict()
for load in doc["loads"]:
    if load["bus"] == 59:
        load["p_mw"] = 350
ohm = 100 / 138**2                           # base_mva / kV²: from ohms to per unit
doc["branches"].append({"from": 38, "to": 59, "r_pu": 5 * ohm, "x_pu": 40 * ohm, "rate_a_mva": 200})
changed = openflux.Network.from_dict(doc)
openflux.solve(changed)

[line] = net.branches_between(69, 77)        # its position, 118; branches count from 0
doc = net.to_dict()
doc["branches"][line]["in_service"] = False
```

The fields of every element are in the
[format](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/formats.md#openfluxnetwork-v0). An unknown one is an error,
so a typing mistake does not go unnoticed. To keep a network and what you found:

```python
import json

changed.save("changed.json")                 # everything; .m for MATPOWER and .raw for PSS/E
changed = openflux.load("changed.json")
with open("result.json", "w") as file:       # with the version, options and a hash of the network
    json.dump(result.document, file)
```

In a notebook, `net.draw(result)` shows the network with the loading of its lines and the voltage of its buses. It needs no
coordinates. See the [guide](https://openflux.eu/learn/guides/draw-network-python), also for pandapower and PyPSA:

```python
drawing = net.draw(result)
drawing.save("network.svg")
```

To look at a network, or to send it to someone, make a link. The network is in the link itself, so nothing is
uploaded. The other way around, `load` reads a network that was drawn in the browser from its "Copy link":

```python
print(net.link())                            # https://openflux.eu/engineer/grid#network=...
```

| Function | Returns |
|---|---|
| `load(path)` | `Network` from a MATPOWER `.m`, PSS/E `.raw` or `.json` file (also of `pandapower.to_json`, without pandapower installed), a file in the IEEE Common Data Format, or an example |
| `net.buses`, `net.branches`, `net.generators`, `net.loads`, `net.shunts` | `Table`: the data of the network, to look things up |
| `net.branches_between(bus, other)` | The positions of the branches between two buses |
| `Network.from_dict`, `from_json`, `from_matpower`, `from_psse` | `Network` from data in memory |
| `net.save(path)`, `net.to_matpower()`, `net.to_psse()` | The network as a MATPOWER `.m`, PSS/E `.raw` (version 33) or `openflux.network` `.json` file, or as text |
| `net.draw(result=None, positions=None, width=800)` | `Drawing`: an SVG for a notebook or a report; `case.draw(result)` for a pandapower or PyPSA network uses its coordinates |
| `net.link()` | A link that opens the network in the [Grid workbench](https://openflux.eu/engineer/grid); `load(link)` reads one |
| `convert(source, target=None)` | The `openflux.network` document, optionally written to a file (a MATPOWER case if it ends in `.m`) |
| `check(net)` | Validation findings (`openflux.check-report`) |
| `diagnose(net, enforce_q_limits=False, ...)` | Why the power flow of the network has no solution (`openflux.diagnosis`): what was found, whether it is shown or suspected, and where |
| `solve(net, method="ac", tolerance_pu=1e-8, max_iterations=10, flat_start=False, enforce_q_limits=False)` | `PowerFlowResult` |
| `net.solve(...)`, `net.diagnose()`, `net.screen(...)`, `net.connection_capacity(...)`, `net.maximum_loading(...)` | The same as the functions of these names with `net` as the first argument |
| `balance(net, ...)` | `Network` whose generators share the load and losses, for files whose set points do not |
| `screen(net, outages=None, pairs=False, method="ac", threads=0, ...)` | `ScreeningResult`: every outage of a branch, a generator or both against the limits; `overload_percent=120` allows branches 120 % of rating A |
| `connection_capacity(net, direction="generation", outages=None, q_per_p=0, ...)` | `CapacityResult`: the largest generation or `"load"` at every bus without a new violation, optionally after every outage too, and what limits it |
| `solve_outages(net, outages=None, outputs=("vm_pu", "va_deg", "loading_percent"), threads=0, ...)` | `BatchResult`, one row per outage |
| `solve_scenarios(net, load_p_mw=None, load_q_mvar=None, generator_p_mw=None, outputs=..., threads=0, ...)` | `BatchResult`, one row per scenario |
| `screen_scenarios(net, outages=None, load_p_mw=None, load_q_mvar=None, generator_p_mw=None, ...)` | `ScenarioScreening`: the same outages in every scenario, such as N-1 for every hour of a year |
| `capacity_scenarios(net, direction="generation", load_p_mw=None, ..., buses=None, outages=None, ...)` | `ScenarioCapacity`: the connection capacity in every scenario |
| `solve_profile(net, profile, generation_follows_load=True, threads=0, ...)` | `ProfileResult`: a power flow for every step of a CSV file or `DataFrame` |
| `network_at(net, profile, step)` | `Network` with the loads and generation of one step |
| `maximum_loading(net, direction="load_and_generation", tolerance_pu=1e-8, max_iterations=20, flat_start=False)` | `ContinuationResult` |

- A solve that fails does not raise: `result.converged` is false and
  `result.status` says why. Reading values from it raises `NotConvergedError`,
  so a failure cannot be mistaken for a solution. Unreadable input raises
  `ValueError` or `FileNotFoundError`.
- A PSS/E file can hold equipment that OpenFlux has no model for. `load` then
  warns, and `net.notes` lists what was left out or approximated.
- `result.document` is the engine's JSON document as a dictionary, with a
  reproducibility record. Fields and units: `spec/formats.md` in the
  repository; equations: `spec/power-flow.md`.
- Solves release the interpreter lock, so a thread pool uses several cores.

## Many cases at once

Which outages does the network survive?

```python
n1 = openflux.screen(net)                    # every branch in turn; pairs=True for N-2
print(n1)                                    # the counts and the five worst outages
n1.summary                                   # {'outages': 186, 'secure': 131, 'with_new_violations': 49, ...}
table = n1.outages.to_pandas()               # new and worse overloads, voltages, load lost, ... per outage
table.loc[n1.by_severity[:10]]               # the ten worst
net.branches.to_pandas().loc[[103]]          # which line is branch 103?

openflux.screen(net, net.branches_between(69, 77))   # (69, 77) would be the branches 69 and 77 together
openflux.screen(net, "generators")           # every generator; "all" for branches and generators
openflux.screen(net, [{"name": "Unit 2 and a line", "branches": [6], "generators": [1]}])
```

The other generators take over what a lost one produced, up to their limits; with
`lost_generation="slack"` the slack bus covers it.

A year of hours, from a CSV file or a `DataFrame` with columns such as `load` (a
factor), `load_mw` (a total) or `generation_mw@12` (at one bus):

```python
import numpy as np
import pandas as pd

hours = pd.date_range("2030-01-01", periods=8760, freq="h")
profile = pd.DataFrame({"load": 0.8 + 0.2 * np.sin(hours.hour * 2 * np.pi / 24)}, index=hours)
year = openflux.solve_profile(net, profile)  # the other generators follow the load
year.summary                                 # {'steps': 8760, 'within_limits': ..., 'with_overloads': ...}
year.branches.to_pandas()                    # highest loading of each branch, and when
worst = openflux.network_at(net, profile, year.by_severity[0])
```

The voltages and loadings themselves, for outages and for load profiles:

```python
import numpy as np

out = openflux.solve_outages(net, [3, 7, (3, 8)])  # branches count from 0; (3, 8) fail together
out.vm_pu, out.loading_percent                     # arrays: (outages, buses), (outages, branches)

base = net.loads["p_mw"]
profile = 0.8 + 0.2 * np.sin(np.arange(8760) * 2 * np.pi / 24)
year = openflux.solve_scenarios(net, load_p_mw=np.outer(profile, base), outputs=["vm_pu"])
year.vm_pu.min(axis=0)                       # lowest voltage of the year at each bus
year.to_pandas()["vm_pu"][38]                # or as a DataFrame, with the bus numbers as columns
```

The work is spread over all processors (`threads=1` for one), and the results do
not depend on how many there are. Every case is a full AC solution with the same
tolerance as `solve`, not a linear estimate. Time per outage, for the outages
that do not split the network:

| | IEEE 118 buses | PEGASE 1,354 buses |
|---|---:|---:|
| `openflux.solve_outages`, 6 cores | 0.03 ms | 0.42 ms |
| `openflux.solve_outages`, 1 thread | 0.13 ms | 2.00 ms |
| pandapower `run_contingency_ls2g` (lightsim2grid), 1 thread | 0.37 ms | 2.08 ms |
| pandapower `runpp` in a loop, numba | 19.5 ms | 32.0 ms |

Intel i5-8400, pandapower 3.5.6, lightsim2grid 0.13.1, all with tolerance 1e-8.
Measure it on your own machine with
[`benchmarks/n_minus_1.py`](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/benchmarks/n_minus_1.py).

## Matrices and sensitivity factors

For your own method, take the matrices the solver itself uses:

```python
from openflux.matrices import admittance, flow_sensitivities, jacobian, lodf, ptdf, voltage_sensitivities

factors = ptdf(net)                          # DC: MW on each branch per MW at each bus
transfer = factors[:, 9] - factors[:, 58]    # MW per MW sent from the 10th to the 59th bus

flow = openflux.solve(net, "dc").branches["p_from_mw"]
after = flow + lodf(net)[:, 7] * flow[7]     # every flow after the outage of branch 7

y = admittance(net)                          # y.bus, y.from_end, y.to_end: Ybus, Yf, Yt
result = openflux.solve(net)
v = result.buses["vm_pu"] * np.exp(1j * np.radians(result.buses["va_deg"]))
injected = v * np.conj(y.bus @ v) * net.base_mva

j = jacobian(net, result)                    # j.matrix, j.angle_buses, j.magnitude_buses
dv = voltage_sensitivities(net, result)      # dv.vm_q[4, 9]: pu at the 5th bus per MVAr at the 10th
df = flow_sensitivities(net, result)         # df.loading_p[7, 9]: % on branch 7 per MW at the 10th bus
print(df.loss_p[9])                          # MW of losses per MW at the 10th bus
```

- Rows and columns are in network order and count from 0. `ptdf(net, [3, 7])` and
  `lodf(net, [3, 7])` compute only those branches, which matters on a large network.
- `ptdf(net, slack=weights)` spreads the slack over buses.
- A column of `lodf` is NaN where the outage cuts buses off: no factor exists there.
- `admittance` and `jacobian` give SciPy sparse arrays (`pip install scipy`).
- Positions are not bus numbers: `result.buses["id"]` has the number at each position. For a
  pandapower net, `case.positions` maps `net.bus` to them, and
  `case.voltage_sensitivities().vm_q.loc[7, 3]` uses the numbers of the net.
- `flow_sensitivities` is the AC counterpart of `ptdf`, at a solution: active and reactive flows (`p_p`, `p_q`, `q_p`,
  `q_q`), loadings and losses, per MW and per MVAr. `case.flow_sensitivities().loading_p.loc[("line", 7), 3]` has it for a
  pandapower net.
- Loads that depend on the voltage are in `jacobian` and both kinds of sensitivities.

How far the linear factors can be trusted is the subject of a notebook,
[`examples/linear-factors.ipynb`](https://github.com/d1ff1cult0/OpenFlux/blob/main/examples/linear-factors.ipynb).

The factors, `Ybus`, `Yf` and `Yt` agree with those of PYPOWER to 1e-11 on the networks
of the validation corpus ([test](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/tests/test_pandapower.py)); the equations are in
`spec/power-flow.md`, section 7a.

## With pandapower

```python
from openflux.pandapower import (
    capacity_timeseries, from_pandapower, run_contingency, run_timeseries, runpp, screen_timeseries,
    to_pandapower,
)

result = runpp(net)                    # solve a pandapower net with OpenFlux
result.res_bus.vm_pu                   # same index as net.res_bus; also res_line, res_trafo, res_gen, ...
result.write_to(net)                   # or fill all res_ tables of the net, as pandapower.runpp(net) does

case = from_pandapower(net)            # or keep the converted network
case.screen()                          # N-1 as a DataFrame that names lines and transformers
case.screen([("line", 3), ("trafo", 0)])
case.capacity()                        # the largest plant at every bus; "load" for consumption
case.capacity(outages="branches")      # and with the limits kept after every outage
openflux.maximum_loading(case.network) # the functions of openflux take the converted network
case.notes                             # what is represented differently, if anything

cases = {"line": {"index": net.line.index}, "trafo": {"index": net.trafo.index}}
run_contingency(net, cases)            # in place of the function of pandapower.contingency
net.res_line.max_loading_percent       # the highest over all outages; cause_index says in which

factors = np.linspace(0.6, 1.1, 96)    # one per time step
profiles = {("load", "p_mw"): pd.DataFrame(np.outer(factors, net.load.p_mw), columns=net.load.index)}
year = run_timeseries(net, profiles)   # without profiles: the ConstControl controllers of the net
year["res_bus.vm_pu"]                  # a row per time step, a column per bus
# ("sgen", "p_mw"), ("gen", "vm_pu"), ("ext_grid", "vm_pu"), ("trafo", "tap_pos") can have profiles too,
# and transformers with a DiscreteTapControl change their tap from step to step

n_1 = screen_timeseries(net, profiles) # every line and transformer outage in every time step
n_1.summary                            # in how many steps each line is overloaded, and by which outage

room = capacity_timeseries(net, profiles, buses=[0], outages="branches")
room.max_mw                            # the largest plant at bus 0 in every time step, with N-1

net = to_pandapower(openflux.load("example:ieee118"))
```

`run_contingency` fills the same dictionary and the same columns of the net as pandapower's function. The loss of each of
1,076 lines of the 1,354-bus PEGASE network, in turn, takes 1.2 s instead of 48 s, or 2.0 s with pandapower's
`run_contingency_ls2g` (lightsim2grid, one thread). On 118 buses, with 166 lines, it is 0.09 s, 5.7 s and 0.06 s
([script](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/benchmarks/run_contingency.py)).
Three-winding transformers and parts that lose their supply are included. The iron losses of a transformer that is out
stay at its bus; in the tests that changes a loading by less than 0.01 percentage points.

`run_outages` keeps all results of every outage instead of the extremes, with a row per outage and a column per element:
`run_outages(net)["res_line.loading_percent"].loc["line", 7]` are the loadings without line 7. All 186 lines and
transformers of the 118-bus network, one by one, take 0.2 s.

`run_timeseries` solves a year of quarter-hours on a 97-bus SimBench network in 1.4 s, where
pandapower's own takes 3.2 minutes, or 1.6 with lightsim2grid ([guide](https://openflux.eu/learn/guides/pandapower-time-series),
[script](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/benchmarks/simbench_series.py)).
`screen_timeseries` solves N-1 for all 8,784 hours on a 110 kV network with 101 lines and transformers, 887,000
power flows, in 27 s ([guide](https://openflux.eu/learn/guides/n-1-every-hour)).

The import takes over the circuit that pandapower builds for its own solver, so
transformer models, three-winding transformers, wards, switches and fused buses
mean the same. Tested with pandapower 3.5.6: voltages agree within 1e-8 pu on 12
pandapower networks with both transformer models, and every case of the
validation corpus survives export, `pandapower.runpp` and re-import within the
corpus tolerances. With `enforce_q_lims=True` they agree within 1e-7 pu on ten networks.
FACTS devices, DC grids and impedances that differ in the two
directions raise `UnsupportedElementsError`. DC lines (`dcline`) are two generators, as in pandapower. Element names
other than bus names, and costs, are not converted.

Every function takes the options of `pandapower.runpp` and uses those that `set_user_pf_options` has stored in the
net. `distributed_slack=True` works in `runpp`, `case.solve` and `run_timeseries`: external grids and generators share the
losses in the ratio of their `slack_weight`. Outages and connection capacity refuse it. `run_control=True` works in `runpp`, for `DiscreteTapControl`. `tdpf=True` and
`trafo_loading="power"` are not supported and raise a `ValueError`. Screening and capacity use `max_loading_percent` of lines and transformers and the voltage limits of the
buses, or 0.9 to 1.1 pu where the net has none.

Voltage-dependent loads (`const_z_p_percent` and the like) are part of the model, also after an outage. Where several
loads, or loads and static generators, share a bus, the results differ from pandapower: OpenFlux gives each load its
own voltage dependence, and pandapower applies the plain mean to all power at the bus
([issue 3187](https://github.com/e2nIEE/pandapower/issues/3187)).

After `write_to`, every column of every `res_` table agrees with that of `pandapower.runpp` within 1e-6 (relative, or
1e-5 absolute) on the nets of the [test](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/tests/test_pandapower_options.py),
with DC lines, wards, motors, storage units and parts without supply among them.

## With PyPSA

```python
from openflux.pypsa import from_pypsa, pf, screen

info = pf(n)                           # instead of n.pf(); also distribute_slack=True
info["converged"]                      # per snapshot and sub-network
n.buses_t.v_mag_pu, n.lines_t.p0       # the same tables as after n.pf()

outages = screen(n, distribute_slack=True)  # AC N-1: every line and transformer, in every snapshot
outages.snapshots.secure                 # how many outages are secure, per snapshot
outages.outages.query("new_overloads > 0")  # by snapshot, component and name

case = from_pypsa(n, n.snapshots[0])   # one snapshot as a network, for the other studies
case.solve()                           # as openflux.solve(case.network); also case.screen() for this snapshot
case.capacity()                        # the largest plant at every bus, and the line that sets the limit
limit = openflux.maximum_loading(case.network)
case.buses.index[limit.critical_bus - 1]          # the name of the bus; case.buses has all numbers
```

`pf` reads the same set points and controls as `n.pf()` and fills the same tables,
but solves all snapshots together. After `n.optimize()`, call
`n.optimize.fix_optimal_dispatch()` first, as for `n.pf()`. On the German
transmission grid of PyPSA's examples (585 buses), in seconds:

| | 168 hours | 744 hours |
|---|---:|---:|
| `openflux.pypsa.pf(n)` | 0.30 | 0.73 |
| `n.pf()` | 3.1 | 12.2 |
| `openflux.pypsa.pf(n, distribute_slack=True)` | 0.45 | 1.16 |
| `n.pf(distribute_slack=True)` | 11.9 | 46.2 |

Median of three runs with version 0.1.0 on an Intel i5-8400, 6 cores, PyPSA 1.4.0; the time includes PyPSA's own preparation of the
network. Measure it with [`benchmarks/pypsa_series.py`](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/benchmarks/pypsa_series.py).
`screen` checks the dispatch of an optimisation with AC power flows, where `n.lpf_contingency()` is
linear: 24 hours of that network with 948 outages each, so 22,752 power flows, take 4.3 s on the same processor.
`outages=["12", ("Transformer", "T1")]` takes only these. The tests compare outages with `n.pf()` on a
network without the branch: loadings, voltages, and the branch and bus where they occur.

The tests compare every result table with `n.pf()` on a network with line and
transformer types, both transformer models, taps on either side, shunts, storage,
links and several sub-networks. Not supported: DC sub-networks, processes,
stochastic networks and custom tables of slack weights; these raise `ValueError`.

## Installing

The package is called `openflux-engine` and imported as `openflux`. It needs only NumPy; what works with pandapower or
PyPSA uses the one that you have. **`pip install
openflux` installs an unrelated project.** The wheels are part of each
[release](https://github.com/d1ff1cult0/OpenFlux/releases), for Linux, macOS and
Windows on Python 3.10 and later (not the free-threaded builds):

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
```

From a checkout of the repository, with a Rust toolchain:

```sh
pip install ./crates/openflux-python
```

## Developing

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install maturin pytest numpy matplotlib "pandapower==3.5.6"
cd crates/openflux-python
maturin develop --release
cargo build --release -p openflux-cli   # for the comparison with the command
pytest
```

The tests run the whole validation corpus: results are within the corpus
tolerances of the references, and the documents are identical to those the
`openflux` command writes.
