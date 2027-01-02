# OpenFlux

[![CI](https://github.com/d1ff1cult0/OpenFlux/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/d1ff1cult0/OpenFlux/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

Open-source power-system analysis: a fast power-flow engine in Rust, a Python package, a
command, and a website that runs the same engine in your browser.

**[Try it at openflux.eu](https://openflux.eu)**: nothing to install, no account.

[![The Grid workbench: raise the load of the IEEE 14-bus network, take a line out, and see the overload, solved in the browser](web/public/screens/workbench-demo.gif)](https://openflux.eu/engineer/grid)

## Start in Python

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.23.0
```

```python
import openflux

net = openflux.load("example:ieee118")    # or a file, such as "grid.raw"
result = net.solve()
print(result)
# pglib_opf_case118_ieee: 118 buses, 186 branches, AC power flow, 4 iterations
# load        4242.0 MW
# generation  4486.1 MW, losses 244.1 MW
# voltage     0.954 pu at bus 38 to 1.016 pu at bus 9
# loading     at most 196.7 %, branch 69-77; 10 overloaded
result.buses["vm_pu"]                     # NumPy arrays
result.buses.to_pandas()                  # a DataFrame
net.link()                                # a link that opens the network in the browser

limit = net.maximum_loading()
limit.lambda_max, limit.critical_bus      # 1.043, 38

openflux.solve_outages(net)               # every N-1 outage, on all cores
# <openflux.BatchResult: 185 of 186 outages converged>
```

`example:ieee118` is part of the package. Your own file can be a MATPOWER `.m`, PSS/E `.raw`, pandapower `.json`,
IEEE CDF or OpenFlux `.json` file. Or try it without installing anything:
[the tour in Google Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/python-tour.ipynb).

## What you can do with it

| | In the browser | In Python |
|---|---|---|
| Solve an AC or DC power flow, and see why one does not converge | [Grid workbench](https://openflux.eu/engineer/grid) | `net.solve()`, `net.diagnose()` |
| Screen every single or double outage | [N-2 on IEEE 118](https://openflux.eu/engineer/lab?case=pglib_case118_ieee&experiment=n-2&method=ac&run=1) | `net.screen()` |
| Find how much every bus can still connect | [A solar park on a feeder](https://openflux.eu/engineer/lab?case=cigre_mv&experiment=capacity&connect=generation&run=1) | `net.connection_capacity()` |
| Find the maximum loading and the PV curve | [Until it collapses](https://openflux.eu/engineer/lab?case=pglib_case118_ieee&experiment=maximum-loading&direction=load_and_generation&run=1) | `net.maximum_loading()` |
| Solve every hour of a year | [Load profile](https://openflux.eu/engineer/lab?case=pglib_case39_epri&experiment=load-profile&balance=1&run=1) | `openflux.solve_profile` |
| Get PTDF, LODF, Ybus and the Jacobian | [Calculators](https://openflux.eu/engineer/calculators) | [`openflux.matrices`](crates/openflux-python/README.md#matrices-and-sensitivity-factors) |
| Open and convert PSS/E RAW, MATPOWER, pandapower and IEEE CDF files | [Converter](https://openflux.eu/engineer/convert) | `openflux.load`, `openflux.convert` |

pandapower and PyPSA networks go in and come back with their own names and tables: [Python guide](crates/openflux-python/README.md).
Most studies are also a [command](crates/openflux-cli/README.md) and a [tool for AI assistants](crates/openflux-cli/README.md#with-an-ai-assistant).

**Learn.** A [course](https://openflux.eu/learn/power-flow-fundamentals) with figures that compute,
[practice problems](https://openflux.eu/learn/practice) with checked answers, and
[60 guides](https://openflux.eu/learn/guides), most with a [notebook](examples/guides/README.md).

**Calculate.** Twenty-three [calculators](https://openflux.eu/engineer/calculators) for an exercise or a quick check, with every step.

<details>
<summary>All calculators</summary>

- Load flow: [step by step with Newton-Raphson, Gauss-Seidel and fast decoupled](https://openflux.eu/engineer/newton-raphson), [Y-bus matrix](https://openflux.eu/engineer/y-bus), [PTDF and LODF](https://openflux.eu/engineer/ptdf-lodf), [PV curve](https://openflux.eu/engineer/pv-curve)
- Power, voltage and per unit: [three-phase power](https://openflux.eu/engineer/three-phase-power), [per-unit values](https://openflux.eu/engineer/per-unit), [voltage drop in a cable](https://openflux.eu/engineer/voltage-drop), [power factor correction](https://openflux.eu/engineer/power-factor)
- Overhead lines: [transmission line models](https://openflux.eu/engineer/transmission-line), [line parameters from the tower](https://openflux.eu/engineer/line-parameters), [line rating by weather](https://openflux.eu/engineer/line-rating), [sag and tension](https://openflux.eu/engineer/sag-tension)
- Transformers and machines: [open-circuit and short-circuit tests of a transformer](https://openflux.eu/engineer/transformer-tests), [induction motors](https://openflux.eu/engineer/induction-motor), [synchronous generators](https://openflux.eu/engineer/synchronous-generator)
- Faults and protection: [short circuit behind a transformer](https://openflux.eu/engineer/transformer-short-circuit), [symmetrical components](https://openflux.eu/engineer/symmetrical-components), [faults in a network](https://openflux.eu/engineer/short-circuit), [relay coordination](https://openflux.eu/engineer/relay-coordination)
- Stability, dispatch and prices: [critical clearing time](https://openflux.eu/engineer/transient-stability), [frequency control](https://openflux.eu/engineer/frequency-control), [economic dispatch](https://openflux.eu/engineer/economic-dispatch), [locational marginal prices](https://openflux.eu/engineer/locational-prices)

</details>

**Teach.** The [Teach page](https://openflux.eu/teach) turns a network into an assignment with a different case for every student
and an answer key, or into a live figure for Moodle or Canvas. It also makes a Moodle question bank
of the practice problems, with other numbers for every student.

**Data.** [38 test networks](https://openflux.eu/engineer/networks) with solutions,
[European electricity prices](https://openflux.eu/explore/prices) (also in [Dutch](https://openflux.eu/nl/stroomprijs/be), [German](https://openflux.eu/de/strompreis/de-lu) and [French](https://openflux.eu/fr/prix-electricite/fr)), generation and flows, [what a battery could have earned](https://openflux.eu/explore/battery) in 15 price zones (at home: [Dutch](https://openflux.eu/nl/thuisbatterij), [German](https://openflux.eu/de/heimspeicher), [French](https://openflux.eu/fr/batterie-domestique)), and an [HTTP API](https://openflux.eu/engineer/api) without a key.

## Install

**Python** 3.10 or later, on Linux, macOS and Windows, with the command above. Nothing is compiled, and only NumPy is
needed. The name is `openflux-engine`, because `openflux` on PyPI is an unrelated project.

**The command**: programs for Linux, macOS and Windows are in the
[latest release](https://github.com/d1ff1cult0/OpenFlux/releases/latest). Or build it with
[Rust](https://rustup.rs) 1.85 or later:

```sh
cargo install --locked --git https://github.com/d1ff1cult0/OpenFlux openflux-cli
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

**For an AI assistant**: the command is also an MCP server, which gives Claude, Copilot in VS Code, Codex and other
programs on your computer the studies as tools. [How to add it to each of them](crates/openflux-cli/README.md#with-an-ai-assistant).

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

Whole studies, with the same result tables:

| | Before | With OpenFlux |
|---|---:|---:|
| PyPSA's German network (585 buses), a month of hours: `n.pf()` | 12.1 s | 0.56 s |
| pandapower, a year of quarter-hours on 97 buses ([guide](https://openflux.eu/learn/guides/pandapower-time-series)) | 3.2 min (1.6 with lightsim2grid) | 1.4 s |
| The same, with tap changers at work ([guide](https://openflux.eu/learn/guides/tap-changer-python)) | 18 min | 4.6 s |
| pandapower `run_contingency`, 1,076 outages on 1,354 buses | 48 s | 1.2 s |

N-1 for every hour of a year on a 110 kV network, 887,000 power flows, takes 27 s ([guide](https://openflux.eu/learn/guides/n-1-every-hour)).

Intel i5-8400 (2017), pandapower 3.5.6, lightsim2grid 0.13.1 (1.4.0 for the year), PyPSA 1.4.0, tolerance 1e-8 pu,
outages that do not split the network. The time of `runpp` includes building its model and
result tables. Measure it yourself: [`n_minus_1.py`](crates/openflux-python/benchmarks/n_minus_1.py),
[`pypsa_series.py`](crates/openflux-python/benchmarks/pypsa_series.py),
[`simbench_series.py`](crates/openflux-python/benchmarks/simbench_series.py).

Tried it on a network of your own? [Tell us how it went](https://github.com/d1ff1cult0/OpenFlux/issues/1),
also if everything was fine.

## What it does not do

Another program may fit your work better: [which free load flow program for which job](https://openflux.eu/learn/guides/load-flow-software).

- Generator reactive limits are reported, and enforced only when you ask for it. Along a PV curve they are not enforced.
- During a power flow the slack bus covers the whole mismatch; `openflux balance` shares
  it over the generators as a separate step. For pandapower and PyPSA networks a distributed slack is an option.
- Tap changers are controlled for pandapower nets only
  ([guide](https://openflux.eu/learn/guides/tap-changer-python)); elsewhere they stay where the file puts them,
  and so do phase shifters. There is no model of HVDC lines: a two-terminal DC line in a PSS/E file becomes a fixed load at both ends.
- Balanced networks and steady state only: no unbalanced phases, no dynamics and no optimal
  power flow in the engine. Short circuits, the stability of one machine and prices with line limits are only in
  [calculators on the website](https://openflux.eu/engineer/calculators), for small systems and by the methods of textbooks.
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
