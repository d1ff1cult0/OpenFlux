# Which IEEE 118-bus system? The versions of the test cases compared

"We use the IEEE 118-bus system" does not say which network that is. The original file, MATPOWER, PGLib-OPF and
pandapower each have their own version of the 14, 30, 57, 118 and 300-bus cases, and their power flows differ: losses of 133 or 244 MW for
the same 118 buses, and a lowest voltage of 0.94 or 0.72 pu for the same 57. This page finds every difference, so that you can say which one you
used and compare with the right numbers.

## Get all versions

```sh
pip install "pandapower==3.5.6"
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
```

```python
import logging
import urllib.request
import warnings
import openflux

warnings.simplefilter("ignore")
logging.disable(logging.WARNING)

SIZES = (14, 30, 57, 118, 300)
MATPOWER = {14: "case14", 30: "case_ieee30", 57: "case57", 118: "case118", 300: "case300"}
nets = {}
for n in SIZES:
    for version, url in (
        ("original", f"https://labs.ece.uw.edu/pstca/pf{n}/ieee{n}cdf.txt"),
        ("MATPOWER", f"https://raw.githubusercontent.com/MATPOWER/matpower/master/data/{MATPOWER[n]}.m"),
        ("PGLib-OPF", f"https://raw.githubusercontent.com/power-grid-lib/pglib-opf/v23.07/pglib_opf_case{n}_ieee.m"),
    ):
        name = url.split("/")[-1]
        urllib.request.urlretrieve(url, name)
        nets[n, version] = openflux.load(name)
print(len(nets), "networks")
```

```text
15 networks
```

The original is the file of the University of Washington archive in the
[IEEE Common Data Format](/learn/guides/ieee-common-data-format).

## Solve them as they are

```python
def row(net):
    d = net.to_dict()
    load = sum(x["p_mw"] for x in d["loads"])
    output = sum(g["p_mw"] for g in d["generators"])
    result = openflux.solve(net)
    if not result.converged:
        return f"{load:9.1f}{output:9.1f}   no solution"
    return f"{load:9.1f}{output:9.1f}{result.summary['branch_losses_mw']:9.2f}{result.buses['vm_pu'].min():9.4f}"

print("                  load      set   losses    V min")
for (n, version), net in nets.items():
    print(f"{n:4} {version:9}" + row(net))
```

```text
                  load      set   losses    V min
  14 original     259.0    272.4    13.39   1.0100
  14 MATPOWER     259.0    272.4    13.39   1.0100
  14 PGLib-OPF    259.0    199.5    16.67   0.9629
  30 original     283.4    300.2    17.56   0.9922
  30 MATPOWER     283.4    300.2    17.56   0.9922
  30 PGLib-OPF    283.4    181.5    20.36   0.9541
  57 original    1250.8    928.9    27.86   0.9359
  57 MATPOWER    1250.8    928.9    27.86   0.9359
  57 PGLib-OPF   1250.8    991.5    29.92   0.9372
 118 original    3668.0   3803.4   132.86   0.9430
 118 MATPOWER    4242.0   4377.4   132.86   0.9430
 118 PGLib-OPF   4242.0   3257.5   244.15   0.9540
 300 original   23246.9  23200.4   408.99   0.9287
 300 MATPOWER   23525.8  23479.4   408.32   0.9288
 300 PGLib-OPF  23525.8  18038.5   no solution
```

"set" is the sum of the generator outputs in the file, in MW. The slack bus supplies what is missing.

**Original and MATPOWER** have the same solution for 14, 30, 57 and 118 buses. Two things look different:

- The load of the 118-bus system is 3,668 MW in one and 4,242 MW in the other. The original has 15 generators with a negative output,
  574 MW together. MATPOWER writes these as loads, and does the same with 7 generators of the 300-bus system. The power flow is the same, but a study that scales the load is not.
- The 300-bus system of MATPOWER lacks a phase shift of -11.4 degrees between buses 196 and 2040, so its solution differs.
  [How to see that](/learn/guides/ieee-common-data-format).

**PGLib-OPF** has the same loads as MATPOWER, and the lines and transformers of the original with the phase shift, but it is a benchmark for optimal power flow. Every generator is set to 1.0 pu,
and outputs and limits are others. The outputs that are set are far below the load, so the slack bus supplies the rest, the losses rise, and
the 300-bus case has no solution at all. Optimise it first, or share the difference over the generators with `openflux.balance`. In return it has
ratings for all branches. The other two have no normal ratings at all.

```python
def differences(a, b, table, field):
    def values(net):
        out = {}
        for x in net.to_dict()[table]:
            out[x["bus"]] = out.get(x["bus"], 0) + x[field]
        return out
    a, b = values(a), values(b)
    return sum(abs(a.get(k, 0) - b.get(k, 0)) > 1e-6 for k in a.keys() | b.keys())

print("buses with another   load  output  voltage set point")
for n in SIZES:
    for version in ("MATPOWER", "PGLib-OPF"):
        counts = [differences(nets[n, "original"], nets[n, version], *x)
                  for x in (("loads", "p_mw"), ("generators", "p_mw"), ("generators", "vm_setpoint_pu"))]
        print(f"{n:4} {version:12}{counts[0]:9}{counts[1]:8}{counts[2]:9}")
```

```text
buses with another   load  output  voltage set point
  14 MATPOWER            0       0        0
  14 PGLib-OPF           0       2        5
  30 MATPOWER            0       0        0
  30 PGLib-OPF           0       2        6
  57 MATPOWER            0       0        0
  57 PGLib-OPF           0       4        7
 118 MATPOWER           15      15        0
 118 PGLib-OPF          15      33       54
 300 MATPOWER            7       7        0
 300 PGLib-OPF           7      64       60
```

## The networks that come with pandapower

They were made from the MATPOWER cases. Compare the voltages:

```python
import numpy as np
import pandapower as pp
import pandapower.networks as pn

for n in SIZES:
    net = getattr(pn, MATPOWER[n])()
    pp.runpp(net)
    v = net.res_bus.vm_pu.sort_index().to_numpy()
    reference = openflux.solve(nets[n, "MATPOWER"]).buses
    k = abs(v - reference["vm_pu"]).argmax()
    print(f"{n:4} largest difference {abs(v - reference['vm_pu'])[k]:.4f} pu, at bus {reference['id'][k]}: "
          f"{v[k]:.4f} instead of {reference['vm_pu'][k]:.4f}")
```

```text
  14 largest difference 0.0000 pu, at bus 5: 1.0195 instead of 1.0195
  30 largest difference 0.0000 pu, at bus 3: 1.0212 instead of 1.0212
  57 largest difference 0.2160 pu, at bus 31: 0.7199 instead of 0.9359
 118 largest difference 0.0136 pu, at bus 81: 0.9832 instead of 0.9968
 300 largest difference 0.1072 pu, at bus 17: 0.9577 instead of 1.0649
```

The 57-bus network of pandapower 3.5.6 has 0.72 pu at bus 31, where the others have 0.94. In MATPOWER the tap ratio is at the first bus of
a branch. In 15 transformers of this case that is the bus with the lower voltage in pandapower, and there the ratio ended up at the other winding.
Moving those 15 ratios to the other end in the MATPOWER case gives pandapower's result:

```python
net = pn.case57()
pp.runpp(net)
kv = dict(zip(range(1, 58), net.bus.vn_kv.sort_index()))
document = nets[57, "MATPOWER"].to_dict()
moved = 0
for b in document["branches"]:
    if b.get("tap_ratio", 1) != 1 and kv[b["from"]] < kv[b["to"]]:
        b["from"], b["to"] = b["to"], b["from"]
        moved += 1
v = openflux.solve(openflux.Network.from_dict(document)).buses["vm_pu"]
print(moved, "ratios moved, difference with pandapower", f"{abs(v - net.res_bus.vm_pu.sort_index()).max():.0e} pu")
```

```text
15 ratios moved, difference with pandapower 5e-09 pu
```

The converter does this too; that is [pandapower issue 3185](https://github.com/e2nIEE/pandapower/issues/3185), with a fix proposed. In the 118-bus
network the reason is another one: the charging of four branches, stored as a magnetizing current with a sign that version 3.5.6 does not
use ([issue 3110](https://github.com/e2nIEE/pandapower/issues/3110)). The 300-bus network has both. With these causes undone,
the voltages of the 118 and 300-bus networks agree within 0.0003 pu too. Until the
networks are replaced, convert the case yourself and check it, as in
[Why pandapower and MATPOWER give different results](/learn/guides/pandapower-from-ppc).

## What to write in a paper

Name the source, the version and what you changed, and give one number that others can check, such as the losses of the base case:

> IEEE 118-bus system, `case118.m` of MATPOWER 8.1, generator set points as in the file, no reactive limits: AC losses 132.86 MW.

- For a power flow that has to agree with textbooks and older papers: the original or MATPOWER.
- For optimal power flow, or for a study of overloads: PGLib-OPF, because it has ratings and limits. Do not call its power flow "the IEEE
  118-bus solution".
- For 30 buses: check that you have `case_ieee30` and not `case30`, which is a different network with a load of 189 MW.

To compare quickly, the [test networks](https://openflux.eu/engineer/networks) on this site are the PGLib-OPF versions, and the Grid workbench can switch the 14, 30, 57 and
118-bus systems to the original set points.
