# IEEE 14-bus system: power flow solution with all voltages and angles

This is the AC power flow of the IEEE 14-bus system with its original set points, on a base of
100 MVA. Losses are 13.393 MW for a load of 259 MW and 73.5 Mvar.

| Bus | Type | Voltage (pu) | Angle (degrees) | Load (MW) | Load (Mvar) |
|--:|:--|--:|--:|--:|--:|
| 1 | slack | 1.0600 | 0.000 | 0 | 0 |
| 2 | PV | 1.0450 | -4.983 | 21.7 | 12.7 |
| 3 | PV | 1.0100 | -12.725 | 94.2 | 19.0 |
| 4 | PQ | 1.0177 | -10.313 | 47.8 | -3.9 |
| 5 | PQ | 1.0195 | -8.774 | 7.6 | 1.6 |
| 6 | PV | 1.0700 | -14.221 | 11.2 | 7.5 |
| 7 | PQ | 1.0615 | -13.360 | 0 | 0 |
| 8 | PV | 1.0900 | -13.360 | 0 | 0 |
| 9 | PQ | 1.0559 | -14.939 | 29.5 | 16.6 |
| 10 | PQ | 1.0510 | -15.097 | 9.0 | 5.8 |
| 11 | PQ | 1.0569 | -14.791 | 3.5 | 1.8 |
| 12 | PQ | 1.0552 | -15.076 | 6.1 | 1.6 |
| 13 | PQ | 1.0504 | -15.156 | 13.5 | 5.8 |
| 14 | PQ | 1.0355 | -16.034 | 14.9 | 5.0 |

| Generator at bus | Active power (MW) | Reactive power (Mvar) |
|--:|--:|--:|
| 1 (slack) | 232.393 | -16.549 |
| 2 | 40 | 43.557 |
| 3 | 0 | 25.075 |
| 6 | 0 | 12.731 |
| 8 | 0 | 17.623 |

::tool[Open this solution in the Grid workbench]{href="/engineer/grid?case=pglib_case14_ieee&set=g1v:1.06,g1p:232.4,g2v:1.045,g2p:40,g3v:1.01,g4v:1.07,g5v:1.09&lesson=guides/ieee-14-bus"}

The link solves the network in your browser. There you can change a load or take out a
branch, and see the flows on all 20 branches. The workbench marks buses 6, 7 and 8 in red,
because the case sets an upper voltage limit of 1.06 pu.

## Why your numbers may differ

- **Another version of the case.** The Power Grid Library (PGLib-OPF) keeps the buses, branches and
  loads but replaces the set points: all generator voltages are 1.00 pu and the generator at bus 2
  delivers 29.5 MW. The losses are then 16.666 MW. The network in our
  [library](https://openflux.eu/engineer/networks/pglib_case14_ieee) is that version; the link above
  puts the original set points back.
- **Rounded voltages.** The voltages stored in the original data are rounded and differ a
  little: 1.019 pu at bus 4, where the solved value is 1.0177 pu.
- **Reactive limits.** The solution above does not enforce them. The slack generator absorbs
  16.5 Mvar, while its lower limit in MATPOWER's `case14` is 0, so a program that enforces
  limits finds another solution, and [not all find the same one](/learn/guides/reactive-limits-python).
- **The shunt.** The capacitor at bus 9 is 19 Mvar at 1 pu. Leave it out and the
  voltages around bus 9 drop.

## Reproduce it in Python

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.23.0
curl -O https://openflux.eu/cases/pglib_case14_ieee.m
```

```python
import openflux

document = openflux.load("pglib_case14_ieee.m").to_dict()
for generator, voltage in zip(document["generators"], [1.06, 1.045, 1.01, 1.07, 1.09]):
    generator["vm_setpoint_pu"] = voltage          # buses 1, 2, 3, 6 and 8
document["generators"][1]["p_mw"] = 40             # bus 2

result = openflux.solve(openflux.Network.from_dict(document))
print(f"{result.summary['branch_losses_mw']:.3f} MW losses")
for bus, vm, va in zip(result.buses["id"], result.buses["vm_pu"], result.buses["va_deg"]):
    print(f"{bus:2d} {vm:.4f} {va:8.3f}")
```

```text
13.393 MW losses
 1 1.0600    0.000
 2 1.0450   -4.983
 3 1.0100  -12.725
 4 1.0177  -10.313
 5 1.0195   -8.774
 6 1.0700  -14.221
 7 1.0615  -13.360
 8 1.0900  -13.360
 9 1.0559  -14.939
10 1.0510  -15.097
11 1.0569  -14.791
12 1.0552  -15.076
13 1.0504  -15.156
14 1.0355  -16.034
```

The original case is part of [PYPOWER](https://pypi.org/project/PYPOWER/) as `case14`. Its
solution agrees with the table within 1e-12 pu and 1e-12 degrees.

## What the system is

The network has 14 buses, 20 branches (three of them transformers with a tap ratio), 5
machines and 11 loads. The machines at buses 3, 6 and 8 are synchronous condensers: they
deliver reactive power only. The case represents a part of the American
Electric Power system in the Midwest of the United States as of February 1962. MATPOWER's `case14` has no
meaningful branch ratings, so loadings that you see in a tool come from a later addition; those in our
library are from PGLib-OPF.

The file of 1962 itself, `ieee14cdf.txt`, can be [read as it is](/learn/guides/ieee-common-data-format).

To learn how such a solution is computed, read
[The power-flow problem](/learn/power-flow-fundamentals/power-flow). To load this
network until it collapses, see [how to draw a PV curve](/learn/guides/pv-curve).
