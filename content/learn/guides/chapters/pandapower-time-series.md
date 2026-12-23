# A year of quarter-hours on a pandapower net

With load and generation profiles a power flow for every quarter of an hour shows how
often a voltage or a line is over its limit, and not only whether it can be. A year has
35,136 of them. This guide solves them all for a SimBench network in a second or two, and
then does so for more solar and wind power than the network has.

It works for any pandapower net with profiles: SimBench only makes it easy to follow. To try
it without installing anything, open the notebook in
[Google Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/simbench-year.ipynb).

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.13.0
pip install "pandapower==3.5.6" "simbench==1.6.3"
```

## Solve the year

```python
import simbench
from openflux.pandapower import run_timeseries

net = simbench.get_simbench_net("1-MV-rural--0-sw")      # 97 buses, 20 kV
profiles = simbench.get_absolute_values(net, profiles_instead_of_study_cases=True)

year = run_timeseries(net, profiles)
print(year)
```

```text
<TimeseriesResult: 35136 of 35136 steps converged; res_bus.vm_pu, res_line.loading_percent, res_trafo.loading_percent>
```

`profiles` is a dictionary from an element and a column to a table, with a row per time
step and a column per element:

```python
for (element, column), table in profiles.items():
    print(element, column, table.shape)
```

```text
load p_mw (35136, 96)
load q_mvar (35136, 96)
sgen p_mw (35136, 102)
gen p_mw (35136, 0)
storage p_mw (0, 0)
```

You can make such a dictionary yourself, for only some of the elements if you like. What
has no profile keeps its value. If your net already has `ConstControl` controllers for
pandapower's own `run_timeseries`, leave `profiles` out: they are used.

## How often is the voltage too high?

The results have the names that pandapower's `OutputWriter` gives them, and are tables with
the index of the net:

```python
vm = year["res_bus.vm_pu"]
too_high = vm > net.bus.max_vm_pu

print(f"highest voltage {vm.max().max():.3f} pu at bus {vm.max().idxmax()}")
print(f"{too_high.any(axis=1).sum() / 4:.0f} hours with a voltage above its limit")
print((too_high.sum() / 4).nlargest(3).to_string())
```

```text
highest voltage 1.063 pu at bus 15
688 hours with a voltage above its limit
15    688.0
14    570.5
0       0.0
```

The limit is 1.055 pu in the 20 kV network, and only two buses exceed it. Each has a wind
turbine, 1.7 and 2.0 MW, behind a line of 4.2 km, and the current that they feed in raises
the voltage along that line.

![A year as a map, a column per day and the hour of the day upwards. Whole days are red, which is above the limit of 1.055 pu, nights included, most of all in December.](voltage-year-simbench.png "The highest voltage at any 20 kV bus in every quarter of an hour of the year. Red is above the limit. Whole days stand out, nights included: it is the wind and not the sun. The notebook has the code. Computed with OpenFlux.")

The lines themselves have room left:

```python
print(f"{year['res_line.loading_percent'].max().max():.0f} % highest line loading")
```

```text
58 % highest line loading
```

## With more solar and wind power

Scale the profiles of the static generators and solve the year again:

```python
for factor in (0.5, 1.0, 1.5, 2.0):
    scaled = profiles | {("sgen", "p_mw"): factor * profiles["sgen", "p_mw"]}
    result = run_timeseries(net, scaled)
    over = (result["res_bus.vm_pu"] > net.bus.max_vm_pu).any(axis=1).sum() / 4
    line = result["res_line.loading_percent"].max().max()
    print(f"{factor} x: {over:5.0f} h above the voltage limit, highest line loading {line:3.0f} %")
```

```text
0.5 x:     0 h above the voltage limit, highest line loading  30 %
1.0 x:   688 h above the voltage limit, highest line loading  58 %
1.5 x:  1958 h above the voltage limit, highest line loading  86 %
2.0 x:  2838 h above the voltage limit, highest line loading 114 %
```

![Four duration curves of the highest voltage in the network. With half the solar and wind power it stays below the limit of 1.055 pu. With 1, 1.5 and 2 times it is above the limit for 688, 1,958 and 2,838 hours, with peaks of 1.063, 1.079 and 1.094 pu.](voltage-duration-simbench.svg "The highest voltage at any 20 kV bus, sorted over the year, for 0.5, 1, 1.5 and 2 times the solar and wind power of the network. Computed with OpenFlux.")

A single power flow for the worst hour only says that the limit is exceeded. The year says
for how long, which helps to choose between a new cable, another tap position and a turbine
that is turned down now and then. Where the new plants could go is the subject of the guide on
[PV hosting capacity](/learn/guides/hosting-capacity).

## What it does and does not do

- `p_mw` and `q_mvar` of loads, static generators and storage units can have a profile, and
  `p_mw` of generators. `scaling` and `in_service` of the net apply. From version
  0.14.0, so can the voltage set point `vm_pu` of generators and external grids.
- `log_variables` picks the results, for example `[("res_ext_grid", "p_mw"), ("res_line",
  "pl_mw")]` for exchange and losses.
- Every step is a power flow of its own, except that a [tap changer](/learn/guides/tap-changer-python) with a
  `DiscreteTapControl` goes on from where it was. The state of charge of a storage unit is not simulated, and
  any other controller is an error.
- Reactive limits of generators count with `enforce_q_lims=True`, or if the net has that stored.
- `year.case` is the network from which every step starts, with the mean of the profiles.
- `year.reproducibility` has the versions, options and hashes of the network and the profiles, to
  publish with your results.
- Loads that depend on the voltage (`const_z_p_percent` and the like) do so in every step. If several share a bus,
  each keeps its own voltage dependence, where pandapower applies the mean to the whole bus.
- A step without a solution is NaN in the tables and False in `year.converged`.

## How fast, and how accurate?

| SimBench network | Buses | OpenFlux | pandapower | pandapower with lightsim2grid |
|:--|--:|--:|--:|--:|
| `1-LV-rural1--0-sw` | 15 | 0.17 s | 2.8 min | 1.4 min |
| `1-MV-rural--0-sw` | 97 | 1.4 s | 3.2 min | 1.6 min |
| `1-HV-mixed--0-sw` | 306 | 2.3 s | 3.3 min | 3.2 min |

Time for the year on an Intel i5-8400 with 6 cores, pandapower 3.5.6 with numba,
lightsim2grid 1.4.0. The time of pandapower is that of its first 1,000 steps times 35.136.
Voltages agree within 1e-8 pu. Most of pandapower's time goes to its controllers and tables,
not to the power flow: lightsim2grid has a class of its own for time series, `TimeSeriesCPP`,
which on one thread computed the voltages of the first network in 0.23 s, where OpenFlux needs
0.38 s on one thread. You then convert the net and the results yourself. The script is
[simbench_series.py](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/benchmarks/simbench_series.py);
run it on your own machine.

If the power flows of a distribution grid are all you need, look at
[power-grid-model](https://github.com/PowerGridModel/power-grid-model) as well, a C++ engine for
batches. For 10,000 power flows of pandapower's `mv_oberrhein` (179 buses), with voltages and
flows:

| | 1 thread | 4 threads |
|:--|--:|--:|
| OpenFlux, `run_timeseries` | 1.7 s | 0.7 s |
| power-grid-model 1.13, `calculate_power_flow` | 1.9 s | 0.5 s |

It is the faster of the two on several threads, and it has state estimation and short circuits.
Its input is its own, with [a converter for
pandapower](https://github.com/PowerGridModel/power-grid-model-io); the voltages after it differ by
2e-6 pu here. OpenFlux takes the profiles and gives the tables of the net as they are, and has the
outages, limits and PV curves of the other guides. The script is
[power_grid_model.py](https://github.com/d1ff1cult0/OpenFlux/blob/main/crates/openflux-python/benchmarks/power_grid_model.py).

The next guide takes out every line in every hour: [N-1 for every hour of a
year](/learn/guides/n-1-every-hour). For PyPSA there is [a guide of its own](/learn/guides/pypsa-ac-power-flow). What a year of
operation says about a network is in the lesson
[A year of operation](/learn/power-flow-fundamentals/year-of-operation).

If you publish results with these networks, cite SimBench: S. Meinecke et al., "SimBench: A
Benchmark Dataset of Electric Power Systems to Compare Innovative Solutions Based on Power
Flow Analysis", [*Energies* 13(12), 3290, 2020](https://doi.org/10.3390/en13123290).
