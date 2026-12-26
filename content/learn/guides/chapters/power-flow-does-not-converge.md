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
def phase_shift(net):     net.trafo["shift_degree"] = 150.0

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
```

## Four quick tests

Change one thing at a time and see whether it solves:

```python
def low(net):
    """A hundredth of all loads and generation."""
    net.load["scaling"] *= 0.01
    net.gen["scaling"] *= 0.01
    return net

print(f"{'':17}{'1 % load':>10}{'no Q limits':>13}{'DC start':>10}{'1e-6 MVA':>10}")
for change in breaks:
    answers = [
        solves(low(network(change))),
        solves(network(change), enforce_q_lims=False),
        solves(network(change), init="dc"),
        solves(network(change), tolerance_mva=1e-3),
    ]
    cells = ["yes" if a else "." for a in answers]
    print(f"{change.__name__:17}{cells[0]:>10}{cells[1]:>13}{cells[2]:>10}{cells[3]:>10}")
```

```text
```

TABLE_TEXT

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
```

A

```python
for change in breaks[3:6]:
    diagnose(change)
```

```text
```

B

```python
for change in breaks[6:]:
    diagnose(change)
```

```text
```
