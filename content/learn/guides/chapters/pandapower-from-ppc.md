# Why pandapower and MATPOWER give different results for the same case

The reason is usually the conversion and not the solver. pandapower describes a network with
physical elements, MATPOWER and PYPOWER with tables of buses and branches, and the
converter `from_ppc` has to translate. In five situations the result is not the same
network. Given an equivalent network, pandapower and
PYPOWER agree within 1.1e-9 pu on all 19 cases of our
[validation set](/trust/validation) that have a solution.

Everything below was measured with pandapower 3.5.6, the current release in December 2026, and
PYPOWER 5.1.21. The first cause is reported in
[pandapower issue 3185](https://github.com/e2nIEE/pandapower/issues/3185). In the
development version of 7 December 2026 (commit 9860f08) causes 1 and 3 are already fixed, so
check your version first.

## The five causes

| | What `from_ppc` 3.5.6 does | What MATPOWER does | Largest voltage difference |
|:-:|:--|:--|:--|
| 1 | Puts the tap on the high-voltage side | Tap at the *from* bus | 0.038 pu (24 buses), 0.209 pu (2,383 buses) |
| 2 | The first generator in the table controls the bus, even if it is out of service | Any generator in service does | 0.123 pu (588 buses) |
| 3 | Transformer charging `BR_B` becomes an inductive magnetizing admittance | Capacitive, half at each end | 0.051 pu (197 buses), 0.00006 pu (2,383 buses) |
| 4 | Slack bus without a generator in service: error "No reference bus is available" | The first PV bus becomes the slack | Error instead of a result (500 buses) |
| 5 | Every generator at a bus keeps its own reactive limits | The limits of the bus are added up | 0.0002 pu (5 buses, PJM), 0.017 pu (5 buses, synthetic) |

Each number is the effect of that cause alone. The networks are PGLib-OPF cases, except for the
last one, a test case of OpenFlux. Cause 5 only matters with `enforce_q_lims=True`; without it the
voltages are the same.

Causes 1 and 3 change the circuit without a message: the power flow converges, to another
operating point.

## Check your own case

Solve the case with both programs. PYPOWER needs no MATLAB:

```sh
pip install "pandapower==3.5.6" "pypower==5.1.21"
```

```python
import numpy as np
import pandapower as pp
from pandapower.converter.pypower import from_ppc
from pypower.api import case24_ieee_rts, ppoption, runpf

def difference(ppc):
    reference, converged = runpf(ppc, ppoption(VERBOSE=0, OUT_ALL=0))
    net = from_ppc(ppc, f_hz=60)
    pp.runpp(net, trafo_model="pi", calculate_voltage_angles=True)
    return np.abs(net.res_bus.vm_pu.to_numpy() - reference["bus"][:, 7]).max()

ppc = case24_ieee_rts()
print(f"{difference(ppc):.4f} pu")
```

```text
0.0385 pu
```

Pass `trafo_model="pi"`: pandapower's default is the T model, which is another circuit
as soon as a transformer has a magnetizing admittance.

Then count what could be responsible:

```python
def causes(ppc):
    bus, gen, branch = ppc["bus"], ppc["gen"], ppc["branch"]
    kv = dict(zip(bus[:, 0], bus[:, 9]))
    transformer = (branch[:, 8] != 0) | (branch[:, 9] != 0)
    units = {b: gen[gen[:, 0] == b, 7] > 0 for b in bus[bus[:, 1] >= 2, 0]}
    slack = bus[bus[:, 1] == 3, 0]
    return {
        "1 from bus is the low-voltage side": sum(kv[f] < kv[t] for f, t in branch[:, :2]),
        "2 first generator is out of service": sum(u.any() and not u[0] for u in units.values()),
        "3 transformers with charging": int((transformer & (branch[:, 4] != 0)).sum()),
        "4 slack buses without a generator": sum(not units[b].any() for b in slack),
        "5 buses with several generators": sum(u.sum() > 1 for u in units.values()),
    }

for name, count in causes(ppc).items():
    print(name, count)
```

```text
1 from bus is the low-voltage side 5
2 first generator is out of service 0
3 transformers with charging 0
4 slack buses without a generator 0
5 buses with several generators 7
```

Only cause 1 applies here, as reactive limits are not enforced.

## Repair the case

Cause 1 disappears if you turn those transformers around before the conversion. This
leaves the network electrically the same:

```python
kv = dict(zip(ppc["bus"][:, 0], ppc["bus"][:, 9]))
for row in ppc["branch"]:
    f, t, ratio = row[0], row[1], row[8] or 1.0
    if kv[f] < kv[t]:
        row[0], row[1] = t, f
        row[2:4] *= ratio**2                    # r and x
        row[4] /= ratio**2                      # b
        row[8], row[9] = 1 / ratio, -row[9]     # tap ratio and phase shift

print(f"{difference(ppc):.0e} pu")
```

```text
5e-11 pu
```

For the others: put the generators in service first in `gen` (2), move `BR_B` of
transformers to bus shunts (3), give the slack bus a generator that is in service (4), and
give the first generator at a bus the summed limits and the others none (5).

Or let OpenFlux read the MATPOWER file, here from the
[network library](https://openflux.eu/engineer/networks/pglib_case24_ieee_rts), and write the pandapower
net:

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.15.0
curl -O https://openflux.eu/cases/pglib_case24_ieee_rts.m
```

```python
import openflux
from openflux.pandapower import to_pandapower

case = openflux.load("pglib_case24_ieee_rts.m")
net = to_pandapower(case)
pp.runpp(net, trafo_model="pi", calculate_voltage_angles=True)
print(f"{np.abs(net.res_bus.vm_pu.to_numpy() - openflux.solve(case).buses['vm_pu']).max():.0e} pu")
```

```text
5e-11 pu
```

## Limits of this comparison

The causes were found by comparing the admittance matrices and bus types that both programs build,
on 26 networks of up to 2,383 buses. Your case may hold something none of them has. A net
that was converted earlier and stored keeps its differences after an update of pandapower.

How each cause was isolated is in the
[validation documentation](https://github.com/d1ff1cult0/OpenFlux/blob/main/validation/README.md).
The tap ratio and the pi model are explained in
[Lines, transformers and the admittance matrix](/learn/power-flow-fundamentals/network-model).
To see how a MATPOWER case behaves without any conversion,
[run it directly](/learn/guides/matpower-without-matlab) or open it in the workbench:

::tool[Open the 24-bus network in the Grid workbench]{href="/engineer/grid?case=pglib_case24_ieee_rts"}
