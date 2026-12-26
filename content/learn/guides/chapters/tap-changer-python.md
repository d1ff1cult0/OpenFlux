# On-load tap changer over a year, in Python

A transformer with an on-load tap changer keeps the voltage of its busbar inside a band. A wide band
lets the voltage wander; a narrow one wears out the tap changer. A year of power flows shows where
the balance is for your network. pandapower has the controller for it, `DiscreteTapControl`, and
OpenFlux runs a year with it in seconds.

The network is a rural 20 kV grid of SimBench with 96 buses, two transformers in parallel and a
profile for every load and generator.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.21.0
pip install "pandapower==3.5.6" "simbench==1.6.3"
```

## A voltage above that moves

With a constant voltage on the 110 kV side a tap changer has little to do. In reality that voltage
moves with the load and the plants elsewhere. Measurements of your own substation are best. SimBench has
none, so this guide **makes a profile up**: 1.025 pu, 1.5 % higher at night and lower by day, with slow
random changes of 1 %.

```python
import copy
import numpy as np
import pandas as pd
import simbench
from openflux.pandapower import run_timeseries

net = simbench.get_simbench_net("1-MV-rural--0-sw")
profiles = simbench.get_absolute_values(net, profiles_instead_of_study_cases=True)

steps = 35136
hour = np.arange(steps) / 4
noise = pd.Series(np.random.default_rng(1).normal(size=steps)).ewm(halflife=16).mean()
above = 1.025 + 0.015 * np.cos(2 * np.pi * (hour - 3) / 24) + 0.01 * noise / noise.std()
profiles["ext_grid", "vm_pu"] = pd.DataFrame({net.ext_grid.index[0]: above})
```

Voltage set points can have a profile like loads can: `("ext_grid", "vm_pu")`, and `("gen", "vm_pu")` for
generators.

## Add the tap changer

```python
from pandapower.control import DiscreteTapControl

net.trafo["tap_changer_type"] = "Ratio"
print(net.trafo[["tap_side", "tap_min", "tap_max", "tap_step_percent"]].to_string())

def year(set_point=None, band=None, plants=1.0):
    n = copy.deepcopy(net)
    n.sgen["scaling"] *= plants
    if set_point:
        DiscreteTapControl(n, n.trafo.index.to_numpy(), set_point - band, set_point + band)
    return run_timeseries(n, profiles, log_variables=[("res_bus", "vm_pu"), ("trafo", "tap_pos")])

fixed, moving = year(), year(1.0, 0.015)
```

```text
  tap_side  tap_min  tap_max  tap_step_percent
0       hv     -9.0      9.0               1.5
1       hv     -9.0      9.0               1.5
```

**Mind `tap_changer_type`.** SimBench leaves it empty, and pandapower 3 ignores `tap_pos` in that case, without
a word: the controller goes to the last tap and the voltage stays the same. OpenFlux warns you.

One controller for both transformers moves them together. Two controllers would do the same here, as
both watch the same busbar.

## Hours outside the limits, and operations

```python
buses = net.bus.index[net.bus.vn_kv == 20]
low, high = net.bus.min_vm_pu[buses[1]], net.bus.max_vm_pu[buses[1]]

def report(name, result):
    vm = result["res_bus.vm_pu"][buses]
    hours = ((vm < low) | (vm > high)).any(axis=1).sum() / 4
    moves = result["trafo.tap_pos"][0].diff().abs().sum()
    print(f"{name:14} {vm.min().min():.3f} to {vm.max().max():.3f} pu   {hours:5.0f} h outside   {moves:5.0f} operations")

print(f"limits {low} to {high} pu")
report("fixed tap", fixed)
for band in (0.009, 0.012, 0.015, 0.02, 0.03):
    report(f"1.00 ± {band:.3f}", year(1.0, band))
```

```text
limits 0.965 to 1.055 pu
fixed tap      0.968 to 1.111 pu    1454 h outside       0 operations
1.00 ± 0.009   0.976 to 1.043 pu       0 h outside    3359 operations
1.00 ± 0.012   0.971 to 1.046 pu       0 h outside    2048 operations
1.00 ± 0.015   0.970 to 1.048 pu       0 h outside    1580 operations
1.00 ± 0.020   0.966 to 1.053 pu       0 h outside    1133 operations
1.00 ± 0.030   0.957 to 1.062 pu     137 h outside     316 operations
```

![Two charts of four days in the network. Above, the highest voltage: with a fixed tap it goes from 0.99 to 1.07 pu and is above the limit of 1.055 pu for 20 of the 96 hours; with the tap changer it stays below 1.04 pu. Below, the position of the tap changer, which moves 18 times between 0 and 3.](tap-changer-days.svg "Four days in June: the highest voltage at any 20 kV bus with a fixed tap and with a band of 1.00 ± 0.015 pu, and the position of the tap changer. The 110 kV voltage is made up. Computed with OpenFlux.")

A band of ± 0.02 pu keeps every bus inside the limits all year with a third of the operations that
± 0.009 pu needs. Wider still, the voltage leaves the limits. A tap changer is typically overhauled after a
fixed number of operations, so this number goes straight into the cost.

The band cannot be narrower than a step. Here a step is 1.5 %, so half of it is 0.75 %. With a band of ± 0.007 pu
the changer would jump from one side to the other and never come to rest. pandapower stops with an error then;
here such a step is False in `result.converged`.

## What a tap changer cannot do

```python
for band in (0.009, 0.02):
    report(f"twice, ± {band:.3f}", year(1.0, band, plants=2.0))
```

```text
twice, ± 0.009 0.976 to 1.076 pu     769 h outside    3337 operations
twice, ± 0.020 0.967 to 1.085 pu     808 h outside    1131 operations
```

With twice the solar and wind power no band is enough. The controller sees its own busbar, and the
voltage rises at the far end of a feeder. Taking the whole network down to help one feeder brings the others to
their lower limit. What does help at the plant itself is
[reactive power](/learn/guides/voltage-sensitivity-python), and what still fits is in
[hosting capacity](/learn/guides/hosting-capacity).

## How it works, and how fast

A step starts from the tap position of the step before, so the year is one long sequence. OpenFlux predicts the whole
path, solves every state on it in parallel, and repeats that where a voltage was not as predicted. It ends
when every decision was made with a solved voltage. The tap positions are therefore exactly those of
pandapower, and the voltages agree within 1e-8 pu.

| Year with the tap changer | Time |
|:--|--:|
| OpenFlux, 6 cores | 4.6 s |
| OpenFlux, 1 thread | 9.8 s |
| pandapower `run_timeseries` | 18 min |

Intel i5-8400, pandapower 3.5.6 with numba; the time of pandapower is that of its first 500 steps times 70.3.

- Transformers with three windings, several levels and `side="hv"` work as in pandapower. The voltage band
  is that of the controller, and nothing happens between two time steps: delays of a tap changer
  that are shorter than a quarter of an hour do not show.
- To set the positions yourself, give them a profile: `("trafo", "tap_pos")`.
- For a single power flow there is `runpp(net, run_control=True)`. N-1 in every hour (`screen_timeseries`) takes the
  taps as they are before the outage, because a tap changer reacts only after a while.
- Other controllers, such as `ContinuousTapControl`, raise an error.

::tool[Change the tap of a transformer in the browser and see the voltages]{href="/engineer/grid?case=pglib_case14_ieee"}

How to put a tap ratio in your own Y-bus is in
[a guide](/learn/guides/transformer-tap-y-bus), and how it enters the equations in the lesson
[Lines, transformers and the admittance matrix](/learn/power-flow-fundamentals/network-model).
