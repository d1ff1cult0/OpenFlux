# N-1 for every hour of a year

An N-1 analysis of the peak hour says whether the network survives the loss of a line *in that
hour*. With wind and solar power the worst hour is often another one, and the question becomes
how many hours a year the network is not N-1 secure, and which line is to blame. That takes one
AC power flow per hour and per outage: 887,000 for the network below. This guide does it in half
a minute, for a pandapower net with profiles.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.4.0
pip install "pandapower==3.5.6" "simbench==1.6.3"
```

## Every outage in every hour

The network is SimBench's `1-HV-mixed--0-sw`: 95 lines of 110 kV and six transformers to the
transmission network. It has 1,411 MW of installed generation, mostly wind, for a load of at
most 222 MW. `screen_timeseries` takes the profiles of
[a year on a pandapower net](/learn/guides/pandapower-time-series) and solves every line and
transformer outage in every time step:

```python
import simbench
from openflux.pandapower import screen_timeseries

net = simbench.get_simbench_net("1-HV-mixed--0-sw")
profiles = simbench.get_absolute_values(net, profiles_instead_of_study_cases=True)

hours = range(0, 35136, 4)                # the first quarter of every hour
year = screen_timeseries(net, profiles, hours)
print(year)
```

```text
<TimeseriesScreening: 101 outages in 8784 time steps, all secure in 0>
```

On a computer with six cores from 2017 that takes 27 s.

## Secure without outages, overloaded with one

`year.steps` has a row per hour: the base case with everything in service, and the highest
loading after any outage.

```python
steps = year.steps
print(f"highest loading in normal operation  {steps.base_max_loading_percent.max():.0f} %")
print(f"highest loading after an outage      {steps.max_loading_percent.max():.0f} %")
print(f"hours with an overload after an outage: {(steps.max_loading_percent > 100).sum()}")

worst = steps.loc[steps.max_loading_percent.idxmax()]
print(f"worst: {worst['at']} at {worst.max_loading_percent:.0f} %, without {worst.outage}")
```

```text
highest loading in normal operation  78 %
highest loading after an outage      155 %
hours with an overload after an outage: 1218
worst: line 53 (HV1 Line 54) at 155 %, without line 74 (HV1 Line 75)
```

No line ever carries more than 78 % of its rating, and still there are 1,218 hours in which
the loss of one line overloads another.

![Two curves of the highest loading in the network, sorted over the hours of the year. In normal operation it starts at 78 percent and never reaches the limit of 100. After the worst outage it starts at 155 percent and is above 100 for 1,218 hours.](n-1-duration-simbench.svg "The highest loading of any line or transformer, sorted over the 8,784 hours of the year: with everything in service, and after the worst single outage of each hour. Computed with OpenFlux.")

## Which lines are to blame?

`year.summary` has a row per line and transformer: the number of hours in which some outage
overloads it, its highest loading, when, and after which outage.

```python
table = year.summary.query("steps_overloaded > 0")
print(len(table), "of", len(year.summary), "lines and transformers")
print(table.head(8).round(1).to_string())
```

```text
18 of 101 lines and transformers
                       steps_overloaded  max_loading_percent     at                 outage
line 53 (HV1 Line 54)              1097                155.1  19820  line 74 (HV1 Line 75)
line 74 (HV1 Line 75)              1097                155.1  19820  line 53 (HV1 Line 54)
line 87 (HV1 Line 88)               999                140.4  10192  line 48 (HV1 Line 49)
line 48 (HV1 Line 49)               999                140.4  10192  line 87 (HV1 Line 88)
line 76 (HV1 Line 77)               721                133.6  19828  line 60 (HV1 Line 61)
line 60 (HV1 Line 61)               721                133.6  19828  line 76 (HV1 Line 77)
line 24 (HV1 Line 25)               675                126.3  10192  line 90 (HV1 Line 91)
line 90 (HV1 Line 91)               675                126.3  10192  line 24 (HV1 Line 25)
```

They come in pairs, two circuits side by side: when one fails, the other takes over its
current. Four corridors cause most of the hours. Two circuits at 78 % each cannot be secure,
because the one that is left would have to carry about 155 %.

## What would it take?

One answer is to turn down the wind and solar power in the critical hours. Scale it in all
hours to see how far one has to go:

```python
for share in (1.0, 0.8, 0.6):
    less = profiles | {("sgen", "p_mw"): share * profiles["sgen", "p_mw"]}
    result = screen_timeseries(net, less, hours)
    over = (result.steps.max_loading_percent > 100).sum()
    print(f"{share:.0%} of the generation: {over:4d} h, up to {result.steps.max_loading_percent.max():.0f} %")
```

```text
100% of the generation: 1218 h, up to 155 %
80% of the generation:  454 h, up to 121 %
60% of the generation:    0 h, up to 90 %
```

Another is to allow a short overload and turn the generation down only after the outage has
happened. With `overload_percent=120` the summary counts the hours above 120 % of the rating:

```python
short_time = screen_timeseries(net, profiles, hours, overload_percent=120)
print((short_time.steps.max_loading_percent > 120).sum(), "hours above 120 %")
print((short_time.summary.steps_overloaded > 0).sum(), "lines above 120 % in some hour")
```

```text
625 hours above 120 %
8 lines above 120 % in some hour
```

## What "secure" means here

`year.secure` is a table of true and false with a row per hour and a column per outage, by the
rules of [`screen`](/learn/guides/n-1-python): the power flow has a solution, no load is cut
off, there is enough generation, and no limit is violated that the same hour keeps without the
outage. Two things follow for this network:

```python
cut_off = ~year.secure & (year.violations == 0)
print((cut_off.sum() > 0).sum(), "lines cut off load in some hours without breaking a limit")
print((steps.base_violations > 0).sum(), "hours with a violation before any outage")
```

```text
26 lines cut off load in some hours without breaking a limit
3812 hours with a violation before any outage
```

- Loads on a single line are lost with it, in every hour. If that is accepted in your network, look at
  `year.violations`, the number of new or worse violations, instead of `year.secure`.
- The violations before any outage are voltages above 1.1 pu. They do not count against an
  outage.

## Only some outages

`outages` picks what fails. An entry is an element of the net, or a list of elements that fail
together, such as both circuits of a corridor:

```python
corridor = screen_timeseries(net, profiles, hours, outages=[("line", 53), [("line", 53), ("line", 74)]])
print(corridor.loading_percent.max().round(1).to_string())
```

```text
line 53 (HV1 Line 54)                            155.1
line 53 (HV1 Line 54) + line 74 (HV1 Line 75)     66.5
```

## Without pandapower

`openflux.screen_scenarios` does the same for a MATPOWER or PSS/E file. It takes a table with a
row per hour and a column per load, and one for the generators:

```sh
curl -O https://openflux.eu/cases/pglib_case118_ieee.m
```

```python
import numpy as np
import openflux

grid = openflux.load("pglib_case118_ieee.m")
document = grid.to_dict()
load = np.array([unit["p_mw"] for unit in document["loads"]])
generation = np.array([unit["p_mw"] for unit in document["generators"]])

shape = np.linspace(0.5, 1.0, 24)         # made up; put your profile here
day = openflux.screen_scenarios(
    grid, load_p_mw=np.outer(shape, load), generator_p_mw=np.outer(shape, generation)
)
print(day)
print("outages that are not secure, per hour:", (~day.secure).sum(axis=1))
```

```text
<openflux.ScenarioScreening: 186 outages in 24 scenarios, all secure in 0>
outages that are not secure, per hour: [15 20 19 20 25 32 32 41 60 41 39 41 51 41 41 44 46 51 50 52 56 53 54 55]
```

## Limits of the method

- Every hour is a steady state of its own. Nobody redispatches, switches or changes a tap after
  the outage, except that other generators replace a lost one.
- The loading is the current divided by the rated current, as in pandapower's `res_line`. For a
  sample of 720 hours and outages it agrees with `pandapower.runpp` within 0.04 percentage points;
  the difference is in the transformers, whose iron losses are shunts at their buses here.
- A part of the network that an outage separates is solved further if it has a generator that
  holds the voltage. pandapower counts it as without supply.
- The results have a row per hour and a column per outage. For large networks, screen only the
  outages that matter, or a month at a time.

If you publish results with this network, cite SimBench: S. Meinecke et al., "SimBench: A
Benchmark Dataset of Electric Power Systems to Compare Innovative Solutions Based on Power
Flow Analysis", [*Energies* 13(12), 3290, 2020](https://doi.org/10.3390/en13123290).
