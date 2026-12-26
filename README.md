# OpenFlux

[![CI](https://github.com/d1ff1cult0/OpenFlux/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/d1ff1cult0/OpenFlux/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

Open-source power-system analysis: a fast power-flow engine in Rust, a Python package, a
command, and a website that runs the same engine in your browser.

**[Try it at openflux.eu](https://openflux.eu)**: nothing to install, no account.

[![The Grid workbench: raise the load of the IEEE 14-bus network, take a line out, and see the overload, solved in the browser](web/public/screens/workbench-demo.gif)](https://openflux.eu/engineer/grid)

## What you can do with it

| | In the browser | In Python | On the command line |
|---|---|---|---|
| Build a network and solve an AC or DC power flow | [Grid workbench](https://openflux.eu/engineer/grid) | `openflux.solve` | `openflux solve` |
| Draw a network, also without coordinates | [Grid workbench](https://openflux.eu/engineer/grid) | [`net.draw(result)`](https://openflux.eu/learn/guides/draw-network-python) | |
| Screen every single or double outage | [N-2 on IEEE 118](https://openflux.eu/engineer/lab?case=pglib_case118_ieee&experiment=n-2&method=ac&run=1) | `openflux.solve_outages` | `openflux screen` |
| Check a PyPSA dispatch with an AC N-1 | | [`openflux.pypsa.screen`](https://openflux.eu/learn/guides/pypsa-n-1) | |
| Find how much every bus can take, with N-1 | [Connection capacity](https://openflux.eu/engineer/lab?case=pglib_case118_ieee&experiment=capacity&connect=generation&run=1) | `openflux.connection_capacity` | `openflux capacity` |
| Solve every hour of a year | [Load profile](https://openflux.eu/engineer/lab?case=pglib_case39_epri&experiment=load-profile&balance=1&run=1) | `openflux.solve_profile` | `openflux series` |
| Make training data for machine learning | | [100,000 power flows in 4 s](https://openflux.eu/learn/guides/power-flow-dataset) | |
| Find the maximum loading and the PV curve | [Until it collapses](https://openflux.eu/engineer/lab?case=pglib_case118_ieee&experiment=maximum-loading&direction=load_and_generation&run=1) | `openflux.maximum_loading`, and a [QV curve](https://openflux.eu/learn/guides/qv-curve-python) | `openflux cpf` |
| Share a mismatch over the generators instead of one slack bus | | [`openflux.balance`, or your own participation factors](https://openflux.eu/learn/guides/distributed-slack-python) | |
| Find the best place and size for a generator on a feeder | | [Every place and size on the 33-bus feeder](https://openflux.eu/learn/guides/distributed-generation-33-bus) | |
| Find the plants that relieve an overloaded line | | [`openflux.matrices.flow_sensitivities`](https://openflux.eu/learn/guides/redispatch-python) | |
| Get PTDF, LODF, Ybus and the Jacobian | [Calculators](https://openflux.eu/engineer/calculators), for small networks | [`openflux.matrices`](crates/openflux-python/README.md#matrices-and-sensitivity-factors) | `openflux factors` (PTDF, LODF) |
| Calculate a short circuit, balanced or not | [Short-circuit calculator](https://openflux.eu/engineer/short-circuit) | [With NumPy, and by IEC 60909](https://openflux.eu/learn/guides/short-circuit-python) | |
| Share a demand over power plants at the lowest cost | [Economic dispatch calculator](https://openflux.eu/engineer/economic-dispatch) | [Lambda iteration with NumPy](https://openflux.eu/learn/guides/economic-dispatch-python) | |
| Find the price at every bus when lines are full | [Locational marginal prices](https://openflux.eu/engineer/locational-prices) | [DC optimal power flow with SciPy](https://openflux.eu/learn/guides/dc-opf-python) | |
| Find how fast a fault must be cleared | [Critical clearing time](https://openflux.eu/engineer/transient-stability) | [Three machines with NumPy](https://openflux.eu/learn/guides/transient-stability-python) | |
| Find the voltages, and the bad meter, from measurements | | [State estimation with NumPy](https://openflux.eu/learn/guides/state-estimation-python) | |
| See the electricity price of today and tomorrow, and the cheapest hours | [Prices per zone](https://openflux.eu/explore/prices), and [in Home Assistant](https://openflux.eu/learn/guides/home-assistant-electricity-prices) | | |
| Get European day-ahead prices, without an API key | [Market explorer](https://openflux.eu/explore/markets) | [A year with pandas](https://openflux.eu/learn/guides/day-ahead-prices-python) | |
| Turn a line rating in kA into the MVA of PyPSA | | [From kA to s_nom, and what a wrong factor hides](https://openflux.eu/learn/guides/line-rating-ka-mva) | |
| Find out which version of an IEEE test case you have | [Test networks](https://openflux.eu/engineer/networks) | [Original, MATPOWER, PGLib-OPF and pandapower compared](https://openflux.eu/learn/guides/ieee-test-case-versions) | |
| Convert between PSS/E RAW and MATPOWER, [from](https://openflux.eu/learn/guides/pandapower-to-psse) and [to pandapower](https://openflux.eu/learn/guides/psse-raw-to-pandapower), and [from IEEE CDF](https://openflux.eu/learn/guides/ieee-common-data-format) | [Converter](https://openflux.eu/engineer/convert) | `openflux.convert` | `openflux convert` |

**To learn it**, there is a [course](https://openflux.eu/learn/power-flow-fundamentals) with figures that compute,
[practice problems](https://openflux.eu/learn/practice) with new numbers every time and checked answers,
[calculators that show every step](https://openflux.eu/engineer/calculators), and
[41 short guides](https://openflux.eu/learn/guides), most of them with a notebook.

**To teach it**, build an exercise in the [Grid workbench](https://openflux.eu/engineer/grid) and press "Copy link":
the whole network is in the link, and nothing is uploaded. The [Teach page](https://openflux.eu/teach) turns that link
into an assignment with a different case for every student and an answer key, or into a live network for Moodle or Canvas.

**For data**, there are [38 test networks](https://openflux.eu/engineer/networks) with their solutions, from IEEE cases to distribution feeders,
[European prices, generation and flows](https://openflux.eu/explore/overview), and an
[HTTP API](https://openflux.eu/engineer/api) without a key.

## Install

**Python** 3.10 or later, on Linux, macOS and Windows, with nothing to compile:

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
```

`pip install openflux` is an unrelated project. To try it without installing anything, open
[the tour in Google Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/python-tour.ipynb).

**The command**: programs for Linux, macOS and Windows are in the
[latest release](https://github.com/d1ff1cult0/OpenFlux/releases/latest). Or build it with
[Rust](https://rustup.rs) 1.85 or later:

```sh
cargo install --locked --git https://github.com/d1ff1cult0/OpenFlux openflux-cli
```

**For an AI assistant**: the command is also an MCP server, which gives Claude, Copilot in VS Code, Codex and other
programs on your computer the studies as tools. [How to add it to each of them](crates/openflux-cli/README.md#with-an-ai-assistant).

## A first look

The IEEE 118-bus system is part of the package. For your own network, give the name of a
MATPOWER `.m`, PSS/E `.raw`, pandapower `.json` or OpenFlux `.json` file.

```python
import openflux
import pandas as pd

net = openflux.load("example:ieee118")    # or a file, such as "grid.raw"
result = openflux.solve(net)
print(result)
# pglib_opf_case118_ieee: 118 buses, 186 branches, AC power flow, 4 iterations
# load        4242.0 MW
# generation  4486.1 MW, losses 244.1 MW
# voltage     0.954 pu at bus 38 to 1.016 pu at bus 9
# loading     at most 196.7 %, branch 69-77; 10 overloaded
result.buses["vm_pu"]                     # NumPy arrays
pd.DataFrame(result.buses)                # with pandas
net.link()                                # a link that opens the network in the browser

limit = openflux.maximum_loading(net)
limit.lambda_max, limit.critical_bus      # 1.043, 38

openflux.solve_outages(net)               # every N-1 outage, on all cores
# <openflux.BatchResult: 185 of 186 outages converged>
```

```console
$ openflux screen example:ieee118
base case       10 overload(s), highest loading 196.7 %
outages         186: 131 secure, 49 with new or worse violations, 1 cutting off load, 4 without enough generation, 1 without solution

outage  status         max loading  on branch  new or worse overloads  lowest voltage  supply
65-68   not converged
38-65   converged      256.8 %      24-70      16                      0.867 at 44
68-69   converged      513.6 %      69-77      14                      0.914 at 47
...
```

More: [Python guide](crates/openflux-python/README.md) with pandapower and PyPSA, the
[reference](https://openflux.eu/engineer/python) of every function,
notebooks with results ([a tour](examples/python-tour.ipynb),
[linear factors against full AC](examples/linear-factors.ipynb),
[every radial layout of a feeder](examples/feeder-reconfiguration.ipynb),
[a year on a distribution network](examples/simbench-year.ipynb), and
[one for each Python guide](examples/guides)),
[load flow in MATLAB or Octave](examples/matlab), [command-line guide](crates/openflux-cli/README.md),
[tools for AI assistants](crates/openflux-cli/README.md#with-an-ai-assistant).

## Checked

99 of 99 scored checks agree with PYPOWER, a Python port of MATPOWER, on 26 networks of 2 to
2,383 buses: AC, DC, reactive limits and maximum loading. The largest AC errors are of order
1e-9 MW and 1e-11 degrees. A check is scored when the reference has a solution; the other 31
are reported. 36 of 36 scored checks on eight [difficult networks](validation/README.md#difficult-cases)
pass as well.

[Method and tolerances](validation/README.md) · [Full report](https://openflux.eu/trust/validation) · [Equations as implemented](spec/power-flow.md)

## Speed

Time per outage in an N-1 analysis from Python, every outage a full AC solution:

| | IEEE 118 buses | PEGASE 1,354 buses |
|---|---:|---:|
| `openflux.solve_outages`, 6 cores | 0.03 ms | 0.42 ms |
| `openflux.solve_outages`, 1 thread | 0.13 ms | 2.00 ms |
| pandapower `run_contingency_ls2g` (lightsim2grid), 1 thread | 0.37 ms | 2.08 ms |
| pandapower `runpp` in a loop, numba | 19.5 ms | 32.0 ms |

A month of hours on PyPSA's German example network (585 buses): 0.56 s with
`openflux.pypsa.pf(n)` instead of 12.1 s with `n.pf()`, with the same result tables. An AC N-1 of
its 24 hours, 22,752 power flows, takes 4.3 s with `openflux.pypsa.screen(n)`.

A year of quarter-hours (35,136 power flows) on a 97-bus SimBench network: 1.4 s with
`openflux.pandapower.run_timeseries(net, profiles)` instead of 3.2 minutes with pandapower's
own (1.6 with lightsim2grid installed), with voltages within 1e-8 pu ([guide](https://openflux.eu/learn/guides/pandapower-time-series)).
With the tap changers of its two transformers at work it is 4.6 s instead of 18 minutes ([guide](https://openflux.eu/learn/guides/tap-changer-python)).

N-1 for every hour of a year on a 110 kV SimBench network, 887,000 power flows: 27 s with
`openflux.pandapower.screen_timeseries(net, profiles)` ([guide](https://openflux.eu/learn/guides/n-1-every-hour)).

pandapower's `run_contingency` on the 1,354 buses, 1,076 outages with all its result columns: 1.2 s instead of 48 s
when it is imported from `openflux.pandapower`.

The largest plant at each of the 82 buses of another 110 kV network that keeps all limits after every one of 116
outages: 0.4 s with `from_pandapower(net).capacity(outages="branches")` ([guide](https://openflux.eu/learn/guides/connection-capacity)).
The same at one bus for every hour of a year: 2.2 minutes with `capacity_timeseries`, to see what a wind farm
with a flexible connection loses ([guide](https://openflux.eu/learn/guides/flexible-connection)).

Intel i5-8400 (2017), pandapower 3.5.6, lightsim2grid 0.13.1 (1.4.0 for the year), PyPSA 1.4.0, tolerance 1e-8 pu,
outages that do not split the network. The time of `runpp` includes building its model and
result tables. Measure it yourself: [`n_minus_1.py`](crates/openflux-python/benchmarks/n_minus_1.py),
[`pypsa_series.py`](crates/openflux-python/benchmarks/pypsa_series.py),
[`simbench_series.py`](crates/openflux-python/benchmarks/simbench_series.py).

Tried it on a network of your own? [Tell us how it went](https://github.com/d1ff1cult0/OpenFlux/issues/1),
also if everything was fine.

## What it does not do

- Generator reactive limits are reported by default. `--enforce-q-limits` enforces them
  by switching buses from PV to PQ, as MATPOWER does, without switching back; along a PV
  curve they are not enforced.
- During a power flow the slack bus covers the whole mismatch; `openflux balance` shares
  it over the generators as a separate step. For pandapower and PyPSA networks a distributed slack is an option.
- Tap changers are controlled for pandapower nets only
  ([guide](https://openflux.eu/learn/guides/tap-changer-python)); elsewhere they stay where the file puts them,
  and so do phase shifters. There is no model of HVDC lines: a two-terminal DC line in a PSS/E file becomes a fixed load at both ends.
- Balanced networks and steady state only: no unbalanced phases, no dynamics and no optimal
  power flow in the engine. Short circuits, the stability of one machine and prices with line limits are only in
  [calculators on the website](https://openflux.eu/engineer/calculators), for small systems and by the methods of textbooks.
- LU fill-in grows quickly on large 2-D synthetic meshes: the 30 000-bus
  synthetic grid takes about 0.83 s end to end with a peak heap of about
  281 MB on the baseline machine (see [benchmarks/README.md](benchmarks/README.md)).
- pandapower's own importer changes some MATPOWER cases, by up to 0.21 pu in voltage on
  six corpus cases. Given an equivalent case, it agrees with PYPOWER and OpenFlux
  ([the five causes](validation/README.md)).

## Run the website yourself

```sh
docker compose up --build    # http://localhost:3000
```

[Development](web/README.md) · [Public instance](deploy/README.md) with TLS, operator details and backups

## Cite

[`CITATION.cff`](CITATION.cff) has the details, and GitHub turns it into BibTeX or
APA under "Cite this repository". Name the version you used.
To let others repeat a result, publish the result document with it: its
`reproducibility` record holds the engine version, the solver settings and a hash of
the network. When you use a library case, cite its source as well.

## Contribute

Bug reports, networks that go wrong, corrections to a lesson and code are all welcome:
[CONTRIBUTING.md](CONTRIBUTING.md) has the setup and a map of the repository. What comes next is in
[ROADMAP.md](ROADMAP.md), the design in [ARCHITECTURE.md](ARCHITECTURE.md). Report security
problems as [SECURITY.md](SECURITY.md) says.

Code: [Apache License 2.0](LICENSE), see also [NOTICE](NOTICE). Lessons: CC BY 4.0. Test networks and
energy data keep the licence of their source ([COMPLIANCE.md](COMPLIANCE.md)).
