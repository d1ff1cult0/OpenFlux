# Power flow does not converge: eight causes and how to find them

`LoadflowNotConverged: Power Flow nr did not converge after 10 iterations!` says that there is no answer, and not why. The reason is
often one wrong number, and sometimes that the network cannot carry the load. This page breaks the IEEE 14-bus system in eight ways, shows
which quick tests tell them apart in pandapower, and lets OpenFlux look for the reason.

Without Python: open the network in the Grid workbench. If a power flow has no solution, the panel next to the diagram says what it found.

::tool[A 14-bus network with one wrong load, in the workbench]{href="/engineer/grid?case=pglib_case14_ieee&set=l3p:7600"}

## Eight broken networks

```sh
pip install pandapower
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.19.0
```

Every function changes one thing in `case14` of pandapower:

```python
import logging
import warnings
import pandapower as pp
import pandapower.networks as pn

warnings.simplefilter("ignore")
logging.disable(logging.WARNING)

def load_times_5(net):    net.load["scaling"] = 5.0
def load_in_kw(net):      net.load.loc[10, ["p_mw", "q_mvar"]] *= 1000
def plant_in_kw(net):     net.gen.loc[0, "p_mw"] *= 1000
def length_in_m(net):     net.line["length_km"] *= 1000
def voltage_in_kv(net):   net.gen.loc[0, "vm_pu"] *= net.bus.vn_kv[1]
def tiny_line(net):       net.line.loc[0, "length_km"] = 1e-11
def reactive_limits(net): net.load["scaling"] = 2.0
def phase_shift(net):     net.trafo.loc[:2, "shift_degree"] = 150.0

breaks = [load_times_5, load_in_kw, plant_in_kw, length_in_m, voltage_in_kv, tiny_line, reactive_limits, phase_shift]

def network(change):
    net = pn.case14()
    change(net)
    return net

def solves(net, **options):
    settings = {"init": "flat", "calculate_voltage_angles": True, "enforce_q_lims": True, "numba": False} | options
    try:
        pp.runpp(net, **settings)
        return True
    except pp.LoadflowNotConverged:
        return False

print("as published:", solves(pn.case14()))
print("broken:", [solves(network(change)) for change in breaks])
```

```text
as published: True
broken: [False, False, False, False, False, False, False, False]
```

## Four quick tests

Change one thing at a time and see whether it solves:

```python
def low(net):
    """A thousandth of all loads and generation."""
    net.load["scaling"] *= 0.001
    net.gen["scaling"] *= 0.001
    return net

print(f"{'':17}{'0.1 % load':>12}{'no Q limits':>13}{'DC start':>10}{'1e-3 MVA':>10}")
for change in breaks:
    answers = [
        solves(low(network(change))),
        solves(network(change), enforce_q_lims=False),
        solves(network(change), init="dc"),
        solves(network(change), tolerance_mva=1e-3),
    ]
    cells = ["yes" if a else "." for a in answers]
    print(f"{change.__name__:17}{cells[0]:>12}{cells[1]:>13}{cells[2]:>10}{cells[3]:>10}")
```

```text
                   0.1 % load  no Q limits  DC start  1e-3 MVA
load_times_5              yes            .         .         .
load_in_kw                yes            .         .         .
plant_in_kw               yes            .         .         .
length_in_m                 .            .         .         .
voltage_in_kv               .            .         .         .
tiny_line                   .            .         .       yes
reactive_limits           yes          yes         .         .
phase_shift                 .            .       yes         .
```

How to read a row:

- **Solves with little load** (`load_times_5`, `load_in_kw`, `plant_in_kw`, `reactive_limits`): lines and transformers are fine, and the
  powers are the reason. Is it the total, or one value? Sort `net.load.p_mw` and `net.gen.p_mw`.
- **Does not solve with little load** (`length_in_m`, `voltage_in_kv`): the load has nothing to do with it. Look at impedances, voltage set
  points and taps.
- **Solves without reactive limits**: the generators cannot hold their voltages. `net.res_gen.q_mvar` after that solve shows which.
- **Solves from a DC start**: there is a solution, and a flat start is too far from it. The default of pandapower, `init="auto"`,
  uses the DC start if voltage angles are calculated.
- **Solves with a looser tolerance**: the answer is there, but rounding keeps the error above the tolerance. Look for a tiny impedance.

If only the first test helps, find out how far the load can grow: see
[How to draw a PV curve and find the maximum loading](/learn/guides/pv-curve).

## Let the computer look

`openflux.diagnose` runs such tests, follows the load up to the point where the solutions end, and replaces values that stand out to see
whether that helps. It says how sure it is: `shown` is what the calculation establishes, `suspected` that the data are unusual and that it
converges without them.

```python
import textwrap
import openflux
from openflux.pandapower import from_pandapower

def diagnose(change):
    print(f"{change.__name__}:")
    grid = from_pandapower(network(change)).network
    answer = openflux.diagnose(grid, enforce_q_limits=True, flat_start=True)
    for finding in answer["findings"]:
        text = f"- {finding['certainty']}: {finding['message']}"
        print(textwrap.fill(text, 110, initial_indent="  ", subsequent_indent="    "))

for change in breaks[:3]:
    diagnose(change)
```

```text
load_times_5:
  - shown: The network cannot carry this load and generation. When both grow together from a low level, the
    solutions end at 80 % of them, a load of 1036 MW instead of 1295 MW. The voltage gives way first at bus 4.
load_in_kw:
  - shown: The network cannot carry this load and generation. When both grow together from a low level, the
    solutions end at 0.977 % of them, a load of 148 MW instead of 15144 MW. The voltage gives way first at bus
    13.
  - suspected: Load that stands out: 15717 MVA at bus 13. The next largest is 96.1 MVA. It converges with a
    thousandth of it. Is it in kW instead of MW?
plant_in_kw:
  - shown: The generators are set to 40000 MW for a load of 259 MW, and the slack bus has to make up the
    difference. With the difference shared over all generators it converges.
```

The first network is healthy and has too much load: 80 % of it fits. The second gives way at 1 % of its load, and the reason stands out: one load
is 160 times as large as the next. In the third the network can carry its load. The slack bus has to absorb 40 GW, and
`openflux.balance(grid)` returns the network with that difference shared over all generators.

```python
for change in breaks[3:6]:
    diagnose(change)
```

```text
length_in_m:
  - shown: It does not converge with a millionth of the load and generation either, so the load is not the
    reason. Look at impedances, taps, phase shifts, shunts and voltage set points.
  - suspected: A quarter of the lines have a reactance of at least 31690 ohm, that of 79224 km of overhead
    line. It converges with a thousandth of the impedance and capacitance of the lines. Is their length in m
    instead of km?
voltage_in_kv:
  - shown: It does not converge with a millionth of the load and generation either, so the load is not the
    reason. Look at impedances, taps, phase shifts, shunts and voltage set points.
  - suspected: Voltage set point far from 1 pu: 141 pu at bus 1. It converges with 1 pu instead.
tiny_line:
  - shown: An impedance is too small to calculate with: branch 1 (0 -> 1) with 6.2e-13 pu. With 1e-5 pu
    instead it converges, and as a connection that makes no difference.
```

A line of 1 km that is entered as 1000 has the reactance of a line around the world. A set point of 141 comes from kV in a field that is
per unit. And a line that stands for a closed switch does not need a real length: use a bus-bus switch, or 1e-5 pu.

```python
for change in breaks[6:]:
    diagnose(change)
```

```text
reactive_limits:
  - shown: The reactive limits are the reason: without them it converges. The voltage set points then need 180
    Mvar at bus 1 (maximum 50), 112 Mvar at bus 2 (maximum 40), 72.7 Mvar at bus 5 (maximum 24), 39.8 Mvar at
    bus 7 (maximum 24).
phase_shift:
  - shown: There is a solution. Newton's method reaches it from the angles of the DC power flow, in 3
    iterations. Its lowest voltage is 1.010 pu, at bus 2.
```

In the last network the transformers turn all angles behind them by 150 degrees, as a Dyn5 transformer does. A flat start has them at 0, half a turn
away. Use `init="dc"`. In OpenFlux `answer["start"]` has the voltages of the solution it found, to start from.

## Converges, and still wrong

A power flow that converges can have the same mistakes in it. Here bus 13 has lost both its lines, and in the second network only one of three
transformers turns the angle:

```python
net = pn.case14()
net.line.loc[(net.line[["from_bus", "to_bus"]] == 13).any(axis=1), "in_service"] = False
print("solves:", solves(net), "| voltage at bus 13:", net.res_bus.vm_pu[13])

net = pn.case14()
net.trafo.loc[0, "shift_degree"] = 150.0
print("solves:", solves(net, enforce_q_lims=False), "| lowest voltage:", round(net.res_bus.vm_pu.min(), 3), "pu")
```

```text
solves: True | voltage at bus 13: nan
solves: True | lowest voltage: 0.263 pu
```

pandapower leaves a bus without supply out and gives `nan`, without a word. MATPOWER files and OpenFlux networks with such a bus are refused, and
`openflux.diagnose` names the bus and the open branches that lead to it. A voltage below 0.8 pu says that something
is wrong even if the solver is content.

## What a diagnosis cannot do

- A suspicion is not a proof. A smelter among villages also stands out, and with a thousandth of it any overloaded network converges.
- A wrong value that looks normal is not found. A load of 30 MW that should be 3 is one of those.
- "80 % of the load" holds if all loads and generators grow together. If only one city grows, the limit is another one.
- pandapower has a check of its own, `pp.diagnostic(net)`. It finds other things, such as values of the wrong type or sign and buses
  without supply. Run both.

With the [command](/engineer/install), for a file of MATPOWER, PSS/E or pandapower: `openflux diagnose case.m`. How every test works is in the
[specification](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/power-flow.md).
