# Run a MATPOWER case without MATLAB

A MATPOWER case is a text file with tables. You need MATLAB to run MATPOWER's own
functions on it, but not to read the tables and solve the power flow. OpenFlux does that
in the browser, with a command or in Python. (MATPOWER itself also runs in GNU Octave,
which is free. Use that if you need its optimal power flow.)

## In the browser

Open the Grid workbench, press *Import* and choose the `.m` file. The power flow is solved
at once and the file stays on your computer. Many common cases are already in the list.

::tool[Open the Grid workbench]{href="/engineer/grid?case=pglib_case118_ieee"}

## With the command

Download the program for Linux, macOS or Windows from the
[latest release](https://github.com/d1ff1cult0/OpenFlux/releases/latest).

```sh
curl -O https://openflux.eu/cases/pglib_case14_ieee.m
openflux solve pglib_case14_ieee.m
```

```text
case            pglib_opf_case14_ieee
method          ac-newton-raphson
status          converged in 4 iteration(s), max mismatch 8.347e-15 pu
buses/branches  14 / 20
generation      275.666 MW, 98.768 MVAr
load            259.000 MW, 73.500 MVAr
branch losses   16.666 MW, 43.697 MVAr
voltage range   0.9629 .. 1.0000 pu
overloaded      0 branch(es)
notice[reactive_limit_violation]: generator 1 at bus 1: Q = -0.476169 pu outside [0, 0.1] pu (limits are not enforced)
notice[reactive_limit_violation]: generator 2 at bus 2: Q = 0.652960 pu outside [-0.3, 0.3] pu (limits are not enforced)
notice[reactive_limit_violation]: generator 3 at bus 3: Q = 0.671199 pu outside [0, 0.4] pu (limits are not enforced)
```

`--format csv` writes the voltages as a table (`--table branches` for the flows) and
`--enforce-q-limits` does what `ENFORCE_Q_LIMS = 1` does in MATPOWER.

## In Python

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.1.0
```

```python
import openflux

net = openflux.load("pglib_case14_ieee.m")
result = openflux.solve(net)
print(result.converged, f"{result.summary['branch_losses_mw']:.3f} MW losses")
print(result.buses["vm_pu"].round(4)[:5])
```

```text
True 16.666 MW losses
[1.     1.     1.     0.9688 0.9672]
```

## What is read

| In the file | Use |
|:--|:--|
| `mpc.version` | Must be `'2'` if present |
| `mpc.baseMVA`, `mpc.bus`, `mpc.gen`, `mpc.branch` | Read, with the units and sign conventions of MATPOWER |
| `mpc.bus_name` | Read if there is one name per bus |
| `mpc.gencost`, `mpc.dcline` and other fields | Ignored |
| `RATE_B`, `RATE_C`, `ANGMIN`, `ANGMAX`, areas and zones | Ignored |
| MATLAB statements such as `mpc.bus(:, 3) = ...` | **Not executed** |

A calculation inside a table, such as `50/2`, is an error with the line number.

:::warning[Cases that end with a unit conversion]
Of the 79 cases that MATPOWER ships, 23 are distribution networks whose loads, and for
most of them the impedances, are converted to MW and per unit by MATLAB statements at the
end of the file, `case33bw` and `case69` for example. OpenFlux 0.1.0 skips those statements without a
warning, reads loads of 1,000 times their size, and stops with "Newton-Raphson
diverged". Do the conversion yourself, as below, or have Octave write a finished
case: `savecase('case33bw_pu.m', loadcase('case33bw'))`.
:::

```sh
curl -O https://raw.githubusercontent.com/MATPOWER/matpower/master/data/case33bw.m
```

```python
document = openflux.load("case33bw.m").to_dict()
ohm = document["buses"][0]["base_kv"] ** 2 / document["base_mva"]
for branch in document["branches"]:
    branch["r_pu"] /= ohm
    branch["x_pu"] /= ohm
for load in document["loads"]:
    load["p_mw"] /= 1000
    load["q_mvar"] /= 1000

feeder = openflux.solve(openflux.Network.from_dict(document))
losses = 1000 * feeder.summary["branch_losses_mw"]
print(f"{losses:.1f} kW losses, lowest voltage {feeder.summary['vm_min_pu']:.4f} pu")
```

```text
202.7 kW losses, lowest voltage 0.9131 pu
```

## Are the results the same as in MATPOWER?

The engine is compared with PYPOWER, the Python port of MATPOWER, on 26 networks of 2 to
2,383 buses. Where the power flow converges, voltages agree within 1e-6 pu and flows
within 1e-4 MW; the largest differences found are far smaller. The
[validation page](/trust/validation) has the numbers per case. Three things to know when
you compare:

- MATPOWER, PYPOWER and OpenFlux all ignore reactive limits unless you ask for them.
- PGLib cases are made for optimal power flow. Their set points may not give a power flow
  that converges; `openflux balance` shares the missing generation over the generators.
- pandapower's importer can change a case. See
  [why pandapower and MATPOWER give different results](/learn/guides/pandapower-from-ppc).

There is no optimal power flow in OpenFlux, which is why costs are ignored.
For PSS/E files, see [the guide on RAW files](/learn/guides/psse-raw). The equations are
in [The power-flow problem](/learn/power-flow-fundamentals/power-flow).
