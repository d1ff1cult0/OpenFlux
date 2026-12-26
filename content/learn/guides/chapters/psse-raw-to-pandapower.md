# PSS/E RAW to pandapower, and check that the voltages stay the same

pandapower 3.5.6 has no reader for PSS/E RAW files. With OpenFlux it takes two lines: `openflux.load` reads the file (versions 29 to 35),
and `to_pandapower` makes the net. You need no PSS/E. This page also tests the two usual detours, through MATPOWER and through PowSyBl. On the
example both give wrong voltages without a message.

```sh
pip install "pandapower==3.5.6" matpowercaseframes "pypowsybl==1.18.0"
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.19.0
curl -O https://raw.githubusercontent.com/lanl-ansi/PowerModels.jl/a4dc996/test/data/pti/case24.raw
```

The example is the 24-bus IEEE reliability test system in version 33, from the tests of PowerModels.jl. For your own file you need only the first and the
last package: `pandapower` and `openflux-engine`.

## Convert

```python
import logging
import warnings
import openflux
import pandapower as pp
from openflux.pandapower import to_pandapower

warnings.simplefilter("ignore")
logging.disable(logging.WARNING)

case = openflux.load("case24.raw")
net = to_pandapower(case, f_hz=60)
pp.runpp(net)
pp.to_json(net, "case24.json")          # to open it again: pp.from_json

print("notes:", case.notes)
print(len(net.bus), "buses,", len(net.line), "lines,", len(net.trafo), "transformers,", len(net.gen), "generators")
```

```text
notes: []
24 buses, 33 lines, 5 transformers, 33 generators
```

Read `case.notes`. It names everything in the file that was approximated or left out, and is empty here. The index of `net.bus` is the bus number of the RAW file.

## Compare the voltages before and after

A RAW file saved from a solved case holds the solution: voltage and angle are in the bus records. The ones here do not come from any program on this
page, so it is a fair test:

```python
def compare(name, vm):
    """Largest difference between the voltages in the file and those in `vm`, by bus number."""
    apart = {bus["id"]: abs(vm[bus["id"]] - bus["vm_pu"]) for bus in case.to_dict()["buses"]}
    worst = max(apart, key=apart.get)
    print(f"{name:22}{apart[worst]:.5f} pu at bus {worst}")

compare("to_pandapower", net.res_bus.vm_pu)
```

```text
to_pandapower         0.00001 pu at bus 19
```

The file has five decimals in its voltages, so there is nothing left to explain. If yours differs, look first at the reactive limits: `runpp` ignores them unless you pass
`enforce_q_lims=True`. Next, the notes.

## The trap: RAW to MATPOWER to pandapower

A usual route is to convert to MATPOWER first (`psse2mpc`, or `case.save`), and to read that with `from_mpc`:

```python
from pandapower.converter.matpower import from_mpc

case.save("case24.m")
detour = from_mpc("case24.m", f_hz=60)
pp.runpp(detour)
detour.res_bus.index = net.bus.index    # from_mpc numbers the buses from 0
compare("through MATPOWER", detour.res_bus.vm_pu)
```

```text
through MATPOWER      0.03901 pu at bus 9
```

The power flow converges, to another network. The `.m` file is right: PYPOWER finds the voltages of the RAW file with it. The mistake is in
`from_mpc`. MATPOWER has the tap ratio at the *from* bus, and the five transformers in this file start at the 138 kV side. pandapower
3.5.6 puts the ratio on the high-voltage side all the same. That is [issue 3185](https://github.com/e2nIEE/pandapower/issues/3185), still open in December 2026.
In a RAW file winding 1 may be the low side as well. To see whether that is so in yours:

```python
kv = {bus["id"]: bus["base_kv"] for bus in case.to_dict()["buses"]}
branches = case.to_dict()["branches"]
print(sum(b["tap_ratio"] != 1 and kv[b["from"]] < kv[b["to"]] for b in branches), "transformers with the ratio at the low side")
```

```text
5 transformers with the ratio at the low side
```

If this prints 0, `from_mpc` can still go wrong in [four other ways](/learn/guides/pandapower-from-ppc).

## The other detour: PowSyBl

PowSyBl reads RAW files itself, and pandapower has a converter for its networks:

```python
import pypowsybl
from pandapower.converter.pypowsybl.from_pypowsybl import from_pypowsybl

pypowsybl.network.load("case24.raw").save("case24.xiidm", format="XIIDM")
detour = from_pypowsybl("case24.xiidm")
pp.runpp(detour)
vm = detour.res_bus.vm_pu.copy()
vm.index = detour.bus.name.str[1:].astype(int)      # "B24" is bus 24
compare("through PowSyBl", vm)
print(len(detour.shunt), "shunts, highest rating", detour.line.max_i_ka.max(), "kA")
```

```text
through PowSyBl       0.06467 pu at bus 6
0 shunts, highest rating 9999.0 kA
```

The converter leaves out the tap ratios, the shunt at bus 6 and the ratings. With the ratios and the shunt put back by hand, the difference is
0.00001 pu again. PowSyBl itself reads the file well: its own power flow agrees with OpenFlux within 1e-7 pu.

## What does not come along

| In the RAW file | In the pandapower net |
|:--|:--|
| Winding ratio | In `vn_hv_kv`, so there is no `tap_pos` to move |
| Three-winding transformer | Three transformers and an extra bus |
| Switched shunt | A shunt at its initial value |
| Ratings B and C | Gone, `max_i_ka` is made from rating A |
| Areas, zones and the ids of loads, machines and circuits | Gone, see below |
| Two-terminal DC line | A load at each end; a note says so |
| VSC and multi-terminal DC, FACTS | Left out; a note says so |

Loads and buses keep the order of the file, so you can add what you miss:

```python
data = case.to_dict()
net.bus["zone"] = [str(bus.get("area", 1)) for bus in data["buses"]]
net.load["name"] = [f"{load['bus']}-{load['id']}" for load in data["loads"]]
print(net.res_load.p_mw.groupby(net.bus.zone.loc[net.load.bus].to_numpy()).sum())
```

```text
1    705.0
2    627.0
3    768.0
4    750.0
Name: p_mw, dtype: float64
```

One number changes meaning. pandapower gives the loading of a line by its current, and the rating in the file is in MVA. At 1.03 pu the same line
reads 3 % lower in pandapower: [loading in MVA or in current](/learn/guides/line-rating-ka-mva#loading-in-mva-or-in-current).

## Without Python, and the way back

The [converter page](/engineer/convert) turns a RAW file into MATPOWER in the browser, and the [Grid workbench](/engineer/grid) opens it. What is
exact in the import and what is not is in [Open a PSS/E RAW file without PSS/E](/learn/guides/psse-raw). For a picture, draw a
[single-line diagram from the RAW file](/learn/guides/draw-network-python). From pandapower to PSS/E goes
[the other way](/learn/guides/pandapower-to-psse).

::tool[Open a RAW file in the browser]{href="/engineer/convert"}

The comparison was repeated for `case73.raw` from the same source: 0.00001 pu with `to_pandapower`, 0.037 pu through MATPOWER and 0.068 pu through PowSyBl. PSS/E itself was
not available for these tests.
