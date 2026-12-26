# Flexible connections: how much energy does curtailment cost?

"The grid is full" usually means that it is full in a few hours of the year. A grid operator that promises a
connection for every hour must look at the worst one. With a flexible connection, also called non-firm, a plant
may be larger if it reduces its output when the network needs that. Whether that is worth it depends on one
number: how much energy is lost. This guide calculates it in Python for a wind farm on a 110 kV network, with an N-1
analysis of every hour of a year.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
pip install "pandapower==3.5.6" "simbench==1.6.3"
```

## The firm connection

The network is that of the guide on [connection capacity](/learn/guides/connection-capacity). There the
planning cases gave bus 53 just 15 MW, the least of all substations: it hangs on a long line that already carries
the power of other wind farms. We want to connect a wind farm at that bus.

SimBench has profiles of a year for every load and plant of the network. The new wind farm gets the profile of the
one that stands there already:

```python
import simbench
from openflux.pandapower import capacity_timeseries

net = simbench.get_simbench_net("1-HV-urban--0-sw")
net.ext_grid.vm_pu = 1.025                       # as in the planning cases
profiles = simbench.get_absolute_values(net, profiles_instead_of_study_cases=True)
hours = range(0, 35136, 4)                       # the first quarter of every hour

bus = 53
farm = net.sgen.index[(net.sgen.bus == bus) & (net.sgen.type == "Wind")][0]
wind = profiles["sgen", "p_mw"].loc[hours, farm] / net.sgen.p_mw[farm]    # from 0 to 1
print(f"{len(wind)} hours, {wind.mean():.0%} of full power on average")
```

```text
8784 hours, 29% of full power on average
```

## The room in every hour

`capacity_timeseries` finds how much the bus can take with the load, sun and wind of every hour. With
`outages="branches"` that must also hold after the outage of any line or transformer:

```python
room = capacity_timeseries(net, profiles, hours, buses=[bus], max_mw=150, outages="branches")
limit = room.max_mw[bus]
print(limit.describe().round(1))
```

```text
count    8784.0
mean      106.9
std        34.6
min        16.3
25%        84.1
50%       122.5
75%       135.5
max       137.3
Name: 53, dtype: float64
```

That is an N-1 analysis with a search in it for each of 8,784 hours, and takes 2.2 minutes on a computer with six
cores from 2017. The lowest value is the firm capacity in this year: 16 MW, close to the 15 MW of the planning
cases. But in half of the hours there is room for more than 120 MW.

What sets the limit, and after which outage?

```python
print(room.limit[bus].value_counts().head(3), room.outage[bus].value_counts().head(3), sep="\n\n")
```

```text
53
line 53 (HV2 Line 54)    8784
Name: count, dtype: int64

53
line 36 (HV2 Line 37)    4860
line 54 (HV2 Line 55)    2984
line 5 (HV2 Line 6)       672
Name: count, dtype: int64
```

It is always the line on which the wind farm hangs, after the loss of one of six other lines.

pandapower gives the same: in 25 random hours the line is just below 100 % at this power, and above it with
0.15 % more.

## What a larger wind farm loses

A flexible wind farm produces what the wind allows, or what the network has room for if that is less:

```python
import pandas as pd

def year(size):
    possible = size * wind                       # MW in every hour, so also MWh
    produced = possible.clip(upper=limit)
    return {
        "possible GWh": possible.sum() / 1000,
        "produced GWh": produced.sum() / 1000,
        "lost %": 100 * (1 - produced.sum() / possible.sum()),
        "hours curtailed": int((produced < possible - 1e-6).sum()),
    }

print(pd.DataFrame({size: year(size) for size in [16, 20, 30, 40, 50, 60, 80, 120]}).T.round(1))
```

```text
     possible GWh  produced GWh  lost %  hours curtailed
16           40.9          40.9     0.0              0.0
20           51.1          51.1     0.0              6.0
30           76.7          75.9     1.1            211.0
40          102.3          97.8     4.4            514.0
50          127.8         117.5     8.1            728.0
60          153.4         135.4    11.7            914.0
80          204.5         167.2    18.3           1223.0
120         306.8         218.3    28.8           1755.0
```

![A curve against the size of the wind farm, from 0 to 120 MW. The share of energy that is lost stays near zero up to 25 MW, is 1 percent at 30 MW and grows almost in a straight line to 29 percent at 120 MW.](flexible-connection.svg "The energy that a flexible wind farm at bus 53 loses to the limits of the network, against its size. Computed with OpenFlux for the 8,784 hours of the SimBench year.")

A wind farm of 30 MW, nearly twice the firm capacity, loses about 1 % of its energy. At 60 MW, almost four times, it is
12 %. Every extra megawatt brings less than the one before: the last 40 MW, from 80 to 120, bring 51 GWh a year,
where the first 40 bring 98.

## Solar on the same connection

The wind farm needs its full connection in few hours, and the sun often shines in others. So a solar plant can share
the connection, which is called cable pooling in the Netherlands. At the same bus the limit holds for the sum of both. The solar
profile comes from a low-voltage network of SimBench; those of the 110 kV network are for whole
medium-voltage grids, wind included.

```python
village = simbench.get_simbench_net("1-LV-semiurb4--0-sw")
sun = village.profiles["renewables"].loc[hours, "PV5"]

def produced(wind_mw, solar_mw):
    return (wind_mw * wind + solar_mw * sun).clip(upper=limit).sum() / 1000

for solar_mw in [30, 60]:
    extra = produced(30, solar_mw) - produced(30, 0)
    possible = solar_mw * sun.sum() / 1000
    print(f"30 MW wind + {solar_mw} MW solar: {extra:.1f} GWh more, of {possible:.1f} possible")
```

```text
30 MW wind + 30 MW solar: 18.8 GWh more, of 20.3 possible
30 MW wind + 60 MW solar: 36.9 GWh more, of 40.6 possible
```

The bus that has room for 16 MW in every hour can take 90 MW of wind and solar together, if both may be curtailed, and
the solar plant still delivers 91 % of its energy.

::interactive[Choose the size of both plants. Red is the energy that does not fit under the black line, the room at bus 53 in each hour, also after any outage. Where the line leaves the chart there is more room than the axis shows.]{component="shared-connection" wind=30 solar=60}

## Before you use such numbers

- **The new plant takes all of the curtailment.** Who reduces first, and who pays, is a matter of rules and contracts.
- **The wind is the same everywhere.** The new farm follows the profile of its neighbours, so it wants to produce exactly
  when the line is full. That is the worst case.
- **Curtailment is preventive here.** Output is reduced so that the network would survive an outage, before there is one.
  Without `outages` you get the room if the plant is switched off right after a fault. At this bus that
  changes little, because one line sets the limit with and without outages.
- **The year is known.** In operation the limit comes from a forecast and needs a margin.
- **One year.** Another year has other wind, and other plants will be connected.

The network and the profiles are from [SimBench](https://simbench.de/en/), licensed under the
[Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). The hours behind the
interactive figure are [a file of 160 kB](https://openflux.eu/data/flexible-connection.json) under the same licence.
