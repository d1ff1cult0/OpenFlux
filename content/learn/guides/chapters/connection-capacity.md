# Connection capacity: how much can every substation take?

A developer wants to connect a wind farm, and the first question is how much power each substation
can still take. Grid operators publish maps with the answer, called connection capacity or hosting capacity
maps. This guide makes one for a 110 kV network in Python: the largest plant at every bus with which all
lines, transformers and voltages stay within their limits, also after the outage of any line
or transformer (N-1), with six combinations of load, wind and sun.

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.17.0
pip install "pandapower==3.5.6" "simbench==1.6.3"
```

## One bus at a time

The network is SimBench's `1-HV-urban--0-no_sw`: 82 buses, 113 lines and three transformers to the 220 kV
grid, with 586 MW of wind and solar power for a load of 490 MW. `capacity` tries a plant at one bus
after the other. It raises the power until something goes beyond its limit:

```python
import simbench
from openflux.pandapower import from_pandapower

net = simbench.get_simbench_net("1-HV-urban--0-no_sw")
case = from_pandapower(net)
print(case.capacity(max_mw=500).sort_values("max_mw").head(8))
```

```text
        max_mw                  limit outage
247  39.154053     voltage at bus 247       
53   57.495117  line 53 (HV2 Line 54)       
282  57.708740  line 53 (HV2 Line 54)       
90   57.983398  line 53 (HV2 Line 54)       
340  58.074951  line 53 (HV2 Line 54)       
75   76.049805     voltage at bus 247       
37   92.773438  line 41 (HV2 Line 42)       
191  93.017578  line 36 (HV2 Line 37)       
```

`limit` is what a little more power would violate. At the bus with the least room that is the voltage; at the
next ones it is a line. The slack bus, here the 220 kV grid, takes the power that the network itself does
not use.

## And after every outage

With `outages="branches"` the limits must also hold after the loss of any line or transformer. For each of the
116 outages the network with the plant is compared with the same outage without it:

```python
secure = case.capacity(max_mw=500, outages="branches")
print(secure.sort_values("max_mw").head(8))
```

```text
        max_mw                  limit                 outage
247  29.193476     voltage at bus 247  line 43 (HV2 Line 44)
75   56.517482     voltage at bus 247  line 43 (HV2 Line 44)
53   56.652904  line 53 (HV2 Line 54)  trafo 0 (HV2 Trafo 1)
282  56.863397  line 53 (HV2 Line 54)  trafo 0 (HV2 Trafo 1)
90   57.077408  line 53 (HV2 Line 54)  trafo 0 (HV2 Trafo 1)
340  57.110816  line 53 (HV2 Line 54)  trafo 0 (HV2 Trafo 1)
196  78.736097     voltage at bus 196  line 43 (HV2 Line 44)
102  84.788799  line 42 (HV2 Line 43)  line 80 (HV2 Line 81)
```

The last column says after which outage the limit is reached.

## The hour that decides

So far every load and every plant ran at full power together. For a new wind farm the critical moment is
another one: an hour with little load and much wind or sun, when the lines already carry the surplus away. SimBench
comes with six such planning cases, as factors on load, wind and sun:

```python
print(net.loadcases)
```

```text
            pload     qload  Wind_p  PV_p  RES_p  Slack_vm
Study Case                                                
hL           1.00  1.000000    0.00  0.00    0.0     1.025
n1           1.00  1.000000    0.00  0.00    0.0     1.025
hW           1.00  1.000000    1.00  0.80    1.0     1.025
hPV          1.00  1.000000    0.85  0.95    1.0     1.025
lW           0.25  0.306358    1.00  0.80    1.0     1.025
lPV          0.25  0.306358    0.85  0.95    1.0     1.025
```

`h` and `l` stand for high and low load, `W` and `PV` for much wind and much sun. The capacity of a bus is the
lowest of the six:

```python
import copy
import pandas as pd

def planning_case(name):
    f = net.loadcases.loc[name]
    n = copy.deepcopy(net)
    n.load.p_mw *= f.pload
    n.load.q_mvar *= f.qload
    n.sgen.p_mw *= n.sgen.type.map({"Wind": f.Wind_p, "PV": f.PV_p})
    n.ext_grid.vm_pu = f.Slack_vm
    return from_pandapower(n)

names = ["hL", "hW", "hPV", "lW", "lPV"]        # "n1" is the same as "hL" here
capacity = pd.DataFrame({
    name: planning_case(name).capacity(max_mw=500, outages="branches").max_mw for name in names
})
print(capacity.median().round(1))
print(capacity.idxmin(axis=1).value_counts())
```

```text
hL     136.0
hW     123.6
hPV    124.9
lW      66.9
lPV     76.2
dtype: float64
lPV    43
lW     37
hL      2
Name: count, dtype: int64
```

```python
room = capacity.min(axis=1)
print(room.describe().round(1))
```

```text
count     82.0
mean      78.6
std       61.3
min       15.2
25%       37.9
50%       66.4
75%      105.0
max      500.0
dtype: float64
```

Low load decides at 80 of the 82 buses, and half of the buses take less than 67 MW, where the first table
suggests 100 MW and more almost everywhere. The four light buses in the north-west hang on one long line
and take some 15 MW each. The 220 kV bus has no limit up to the 500 MW that we tried.

![A map of the 110 kV network with its lines and 82 buses. The buses are coloured by the largest plant they can take, from light for under 25 MW to dark for 100 MW and more.](connection-capacity-simbench.svg "The largest plant at each bus that violates no limit in any of the planning cases, with everything in service and after every single outage. Computed with OpenFlux on SimBench's 1-HV-urban--0-no_sw.")

## Is it right?

Every answer is a power that was solved with a full AC power flow and kept the limits. For the case `lW`
we repeated all of it with pandapower: each plant at its capacity, at each bus, after each outage that leaves
the bus connected. That took 9,645 power flows and five minutes. All but one bus keep their limits
there too. The exception is bus 250, where a transformer reaches 100.006 %: OpenFlux counts the
iron losses of a transformer at its bus and not in its loading. With 0.12 % more power every
limit named in the table is violated.

## Limits of the method

- The buses are separate questions. If one plant is built, the room at the others changes: add it
  to the network and calculate again. For many plants at once there is the
  [Monte Carlo method](/learn/guides/hosting-capacity).
- The search assumes that a power above a violating one violates a limit too.
- The answer holds for the worst case. A plant that can reduce its output in those hours may be larger:
  [flexible connections](/learn/guides/flexible-connection) shows what that costs.
- What an outage violates by itself is not held against a bus, as long as the plant does not make it
  clearly worse: 5 percentage points for a loading, 0.005 pu for a voltage.
  [N-1 analysis](/learn/guides/n-1-python) finds those outages.
- The plant brings no reactive power, unless you ask for it: `q_per_p=-0.33` is a plant that takes in reactive
  power at a power factor of 0.95.
- Short-circuit current, protection, harmonics and stability matter for a real connection and are not
  part of a power flow.

`case.capacity("load")` asks the same for consumption, such as a data centre or a charging hub. Without
pandapower the function is `openflux.connection_capacity(network)`, and the command
`openflux capacity case.m --n-1`.

::tool[Try it on a network in your browser]{href="/engineer/lab?case=pglib_case118_ieee&experiment=capacity&connect=generation&run=1"}

The network is from [SimBench](https://simbench.de/en/), licensed under the
[Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).
