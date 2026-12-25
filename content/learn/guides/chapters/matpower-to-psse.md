# Convert a MATPOWER case to a PSS/E RAW file

Most open test networks are MATPOWER files, and many companies work with PSS/E. This page turns a `.m` case into a `.raw` file of
version 33, without MATLAB and without PSS/E. A network from pandapower or PyPSA can take the same way.

The quickest way is the converter page. It works in your browser: the file is not uploaded.

::tool[Convert a MATPOWER case in the browser]{href="/engineer/convert"}

## In Python

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.17.0
curl -O https://openflux.eu/cases/pglib_case14_ieee.m
curl -O https://openflux.eu/cases/pglib_case118_ieee.m
```

```python
import warnings
import openflux

net = openflux.load("pglib_case14_ieee.m")
net.save("case14.raw")
print("".join(open("case14.raw").readlines()[:5]), end="")
```

```text
0, 100.0, 33, 0, 0, 60.0 / Written by OpenFlux 0.17.0
pglib_opf_case14_ieee
Written by OpenFlux 0.17.0
1, '            ', 1.0, 3, 1, 1, 1, 1.0, 0.0, 1.06, 0.94, 1.06, 0.94
2, '            ', 1.0, 2, 1, 1, 1, 1.0, 0.0, 1.06, 0.94, 1.06, 0.94
```

The first line has the system base in MVA and the version. The next two are titles, and then the buses begin. The command does the same:

```sh
openflux convert pglib_case118_ieee.m -o case118.raw
```

```text
note: wrote the charging of 2 transformers as shunts at both buses, which stay when the transformer is taken out
```

## Check the file before you use it

Read it again and compare the power flows. This finds what a conversion can lose without a message, such as a tap at the wrong
end of a transformer.

```python
with warnings.catch_warnings(record=True) as notes:
    warnings.simplefilter("always")
    for name in ("pglib_case14_ieee", "pglib_case118_ieee"):
        net = openflux.load(f"{name}.m")
        net.save(f"{name}.raw")
        before, after = openflux.solve(net), openflux.solve(openflux.load(f"{name}.raw"))
        print(f"{name}: largest difference {abs(before.buses['vm_pu'] - after.buses['vm_pu']).max():.0e} pu")
print(len(notes), "note:", notes[0].message)
```

```text
pglib_case14_ieee: largest difference 6e-16 pu
pglib_case118_ieee: largest difference 8e-16 pu
1 note: pglib_opf_case118_ieee: wrote the charging of 2 transformers as shunts at both buses, which stay when the transformer is taken out
```

A program that reads its own files proves little, so other programs read them too. VeraGrid and ANDES solved the files of 27 networks
with up to 2,853 buses, and found the same voltages wherever they make the same assumptions. PSS/E itself was not available. If you
have it, [tell us what it says](https://github.com/d1ff1cult0/OpenFlux/issues/5).

## If the voltages differ in the other program

- **Reactive limits.** MATPOWER leaves the limits of generators alone unless you ask for them. PSS/E can apply them, and some programs give a
  generator whose two limits are equal a fixed reactive power. Compare with `openflux.solve(net, enforce_q_limits=True)`.
- **Loads at a low voltage.** Some programs turn constant power into an impedance below about 0.7 or 0.8 pu.
- **The starting point.** The file has the voltages of the MATPOWER case, which often are not a solution. If the other program does not
  converge from there, solve the case first and store the result, as below.

```python
solution = openflux.solve(net).buses
case = net.to_dict()
for bus, vm, va in zip(case["buses"], solution["vm_pu"], solution["va_deg"]):
    bus.update(vm_pu=float(vm), va_deg=float(va))
with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    openflux.Network.from_dict(case).save("case118_solved.raw")
print(openflux.solve(openflux.load("case118_solved.raw")).iterations, "iterations from the solved voltages")
```

```text
0 iterations from the solved voltages
```

## What is written in another way

| In MATPOWER | In the RAW file |
|:--|:--|
| Line charging of a transformer | A fixed shunt at each end, as transformers in PSS/E have none; note |
| Generator at a PQ bus | A negative load, as PSS/E takes a load bus to have no generation; note |
| Infinite limits | 9999 MW or Mvar; note |
| Bus numbers above 999,997 | The lowest free numbers; note |
| Bus names | At most 12 characters; note |
| Ratings A, B and C | The same, as MVA |
| Costs and angle limits | Not written |

A MATPOWER case has no frequency, no machine reactances, no areas with names and no control of taps. The file has 60 Hz and a source
reactance of 1 pu, which a power flow does not use. Do not use it for short circuits or dynamics before you replace them.

Loads with constant current or impedance keep their shares, as `IP`, `IQ`, `YP` and `YQ`. MATPOWER files do not have them, but a network
from pandapower does: `openflux.pandapower.from_pandapower(net).network.save("grid.raw")`. Bus numbers of pandapower start at 0, which PSS/E does not
allow, so read the note on what bus 0 is called.

One snapshot of a PyPSA network goes the same way: `openflux.pypsa.from_pypsa(n, n.snapshots[0]).network.save("grid.raw")`. The buses get
numbers from 1, and their names go with them. For PyPSA's model of the German grid, with 585 buses, VeraGrid finds the same voltages and
losses in the file as OpenFlux.

The other direction is in [Open a PSS/E RAW file without PSS/E](/learn/guides/psse-raw), and every field in the
[format description](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/formats.md#psse-raw-export). PSS/E is a product of Siemens,
which has no part in OpenFlux.
