# Convert a pandapower net to PSS/E or MATPOWER

A colleague works with PSS/E, or a paper needs a MATPOWER case, and your network is in pandapower. This page turns the net into a
`.raw` file of version 33 or a `.m` case, and checks that the voltages are still the same.

Without Python: save the net with `pandapower.to_json(net, "net.json")` and choose that file on the converter page. It works in your
browser, and the file is not uploaded.

::tool[Convert a pandapower net in the browser]{href="/engineer/convert"}

## In Python

```sh
pip install pandapower
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
```

The example is a medium-voltage network with two transformers, 147 loads and 153 generators that comes with pandapower.

```python
import warnings
import openflux
import pandapower as pp
import pandapower.networks as nw

net = nw.mv_oberrhein()
net.sn_mva = 100
pp.to_json(net, "net.json")

with warnings.catch_warnings(record=True) as notes:
    warnings.simplefilter("always")
    grid = openflux.load("net.json")
    grid.save("net.raw")
    grid.save("net.m")
for note in notes:
    if str(note.message).startswith("MV Oberrhein: "):
        print("-", str(note.message).removeprefix("MV Oberrhein: "))
```

```text
- 179 buses without a voltage limit in the net, for which studies use 0.9 to 1.1 pu
- iron losses of transformers are shunts at their buses
- 6 branches with one open end: a bus is added there, so that their charging counts
- gave other numbers to buses, as PSS/E allows 1 to 999997: 0 is now 9
- changed 6 bus names to at most 12 characters without accents and quotes
- wrote 153 generators at buses that do not hold their voltage as negative loads
- wrote the charging of 2 transformers as shunts at both buses, which stay when the transformer is taken out
- wrote 8 infinite limits of generators as 9999 MW or Mvar, which PSS/E takes for no limit
- gave other numbers to buses, as MATPOWER allows 1 and above: 0 is now 9
```

These are the things that differ between the programs. The notes on your own net tell you what to look at. The command
`openflux convert net.json -o net.raw` prints the same ones.

> **Set `sn_mva` to 100 first.** pandapower works with a base of 1 MVA unless you say otherwise. It changes no voltage and no flow, but
> 100 MVA is what most transmission files have, and some programs take it for granted: ANDES reads a file with a base of 1 MVA
> and gives other voltages.

## Check the voltages

```python
pp.runpp(net, numba=False)
for name in ("net.json", "net.raw", "net.m"):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        buses = openflux.solve(openflux.load(name)).buses
    vm = dict(zip(buses["id"], buses["vm_pu"]))
    solved = net.res_bus.vm_pu.dropna()
    apart = max(abs(vm[i] - v) for i, v in solved.items() if i > 0)
    print(f"{name:9} {len(vm)} buses, largest difference from pandapower {apart:.0e} pu")
```

```text
net.json  185 buses, largest difference from pandapower 1e-13 pu
net.raw   185 buses, largest difference from pandapower 2e-13 pu
net.m     185 buses, largest difference from pandapower 2e-13 pu
```

The file has six buses more than the net: one for the open end of every line with an open switch, whose charging still counts. Bus 0 is
left out of the comparison, because it has another number in the files.

A program that agrees with itself proves little. VeraGrid and ANDES, which have readers of their own, solved the RAW files of ten pandapower
networks with a base of 100 MVA. VeraGrid finds the same voltages within 2e-9 pu, and ANDES within 6e-5 pu. PSS/E itself was not
available. If you have it, [tell us what it says](https://github.com/d1ff1cult0/OpenFlux/issues/5).

## Why it is more than renaming columns

A pandapower net describes equipment, and the two formats describe a per-unit network. In between, the converter does what `runpp` does
before it solves:

| In pandapower | In the file |
|:--|:--|
| Closed bus-bus switch | One bus, with the lowest number of the two |
| Open switch at a line | A bus at the open end |
| Lines in ohm and nF per km | Per unit, with all parallel lines in one |
| Tap position and vector group | Ratio and angle of the transformer |
| Iron losses and no-load current | Shunts at the buses |
| Three windings | A star of three transformers and a bus in the middle |
| Static generator | A negative load in the RAW file, a generator in the MATPOWER case |
| Bus 0 | The lowest free number, as both formats start at 1 |

Controllers are not run: a transformer gets the tap position that is in the net. Run `pp.runpp(net, run_control=True)` before you save the
net if a controller should set it.

## What does not go with it

- **Costs.** `poly_cost` and `pwl_cost` are not converted, so the case is for power flow and not for optimal power flow.
- **Short-circuit and zero-sequence data.** Neither file has them.
- **Coordinates and profiles.** They have no place in either format. The Grid workbench does use coordinates: import `net.json` there to see
  the network on its map.
- **SVCs and converters.** The converter names them and stops, because results without them would be wrong. Take them out of service to
  convert the rest. A transformer with a tap table gets the ratio, angle and impedance of its present position.

If the voltages differ in the other program, look at the reactive limits of generators first: `runpp` ignores them unless you pass
`enforce_q_lims=True`. More on that is in [Convert a MATPOWER case to a PSS/E RAW file](/learn/guides/matpower-to-psse). For the
other direction, see [PSS/E RAW to pandapower](/learn/guides/psse-raw-to-pandapower) and [Why pandapower and MATPOWER give different results for the same case](/learn/guides/pandapower-from-ppc).
