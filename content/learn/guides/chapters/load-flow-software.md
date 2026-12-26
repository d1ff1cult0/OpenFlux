# Free load flow software compared: which program for which job?

There are good open-source programs for power flow, and they were made for different work. This page says which one to
take for what, solves one network with six of them, and shows why two correct programs can still print different voltages.

We make one of them, OpenFlux, so read this with that in mind. It is a small, young program, and for
many jobs below another one is the better choice. What the others can do is taken from their own documentation, in December 2026.

## The short answer

| You want to | Take | Why |
|---|---|---|
| Model a European distribution or transmission grid in Python | [pandapower](https://www.pandapower.org/about/) | Lines and transformers from standard types, switches, short circuits to IEC 60909, state estimation, three-phase power flow |
| Follow a textbook or paper that uses MATLAB | [MATPOWER](https://matpower.org/) | Power flow, continuation and optimal power flow; also runs in the free GNU Octave |
| Plan an energy system: which plants, storage and lines to build | [PyPSA](https://docs.pypsa.org) | Optimises dispatch and investment over many hours |
| Compare formulations of optimal power flow | [PowerModels.jl](https://lanl-ansi.github.io/PowerModels.jl/stable/) | AC, DC and the relaxations behind one interface, in Julia |
| Study a North American feeder phase by phase | [OpenDSS](https://opendss.epri.com/IntroductiontoOpenDSS.html) | Made for unbalanced distribution feeders; also harmonics and yearly simulations |
| Work with CGMES files or the grids of transmission operators | [PowSyBl](https://powsybl.readthedocs.io/projects/pypowsybl/en/stable/) | Reads CGMES, UCTE and PSS/E, security analysis with remedial actions, HVDC lines |
| Simulate what happens in the seconds after a fault | [ANDES](https://docs.andes.app/en/latest/) | Transient stability and eigenvalues, reads PSS/E RAW and DYR |
| Draw and calculate in a desktop program | [VeraGrid](https://github.com/SanPen/VeraGrid) (was GridCal) | A graphical interface over a wide range of studies |
| Run very many calculations on a distribution grid | [power-grid-model](https://power-grid-model.readthedocs.io/en/stable/) | C++ core with batches, symmetric and asymmetric, state estimation, short circuits |
| Open a case file at once, without installing anything | [OpenFlux](https://openflux.eu/engineer/grid) | Runs in the browser; the file stays on your computer |
| Solve every outage or a year of hours of a balanced network, from pandapower, PyPSA or a case file | [OpenFlux](https://github.com/d1ff1cult0/OpenFlux) | Made for many power flows at once ([measured](https://github.com/d1ff1cult0/OpenFlux#speed)) |

If you start today, work in Python and have no special wish, take pandapower. It has a wide set of
functions for ordinary grid studies, good documentation and many users who have had your question before.

## One network, the same answer

The network is the IEEE 118-bus system of PGLib, as a MATPOWER file. First OpenFlux, whose voltages are what we compare with:

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
pip install "pandapower==3.5.6" "pypowsybl==1.18.0" matpowercaseframes scipy
curl -O https://openflux.eu/cases/pglib_case118_ieee.m
```

```python
import logging
import warnings
import numpy as np
import openflux

warnings.filterwarnings("ignore")
logging.disable(logging.WARNING)

FILE = "pglib_case118_ieee.m"
reference = openflux.solve(openflux.load(FILE)).buses["vm_pu"]

def compare(name, vm):
    worst = np.abs(np.asarray(vm) - reference).max()
    print(f"{name:34}", "the same" if worst < 1e-8 else f"up to {worst:.5f} pu different")
```

pandapower reads the file with its MATPOWER converter:

```python
import pandapower as pp
from pandapower.converter.matpower import from_mpc

net = from_mpc(FILE, f_hz=60)
pp.runpp(net)
compare("pandapower", net.res_bus.vm_pu)
```

```text
pandapower                         the same
```

PowSyBl wants the binary `.mat` form of the case, which SciPy can write. Its answer is a different one:

```python
import pypowsybl
from matpowercaseframes import CaseFrames
from scipy.io import savemat

case = CaseFrames(FILE)
tables = {name: getattr(case, name).to_numpy(float) for name in ("bus", "gen", "branch")}
savemat("case118.mat", {"mpc": {"version": "2", "baseMVA": 100.0, **tables}})
grid = pypowsybl.network.load("case118.mat")

def voltages(**settings):
    pypowsybl.loadflow.run_ac(grid, pypowsybl.loadflow.Parameters(**settings))
    grid.per_unit = True
    vm = grid.get_buses().v_mag
    grid.per_unit = False
    where = grid.get_bus_breaker_view_buses().bus_id        # "BUS-12" -> the bus of the calculation
    return [vm[where[f"BUS-{number}"]] for number in range(1, 119)]

compare("PowSyBl, as it comes", voltages())
```

```text
PowSyBl, as it comes               up to 0.06436 pu different
```

## Why the numbers differ

Nothing is wrong there. PowSyBl starts from the habits of transmission operators, the case file from those of MATPOWER.
Change one setting after the other, and the difference disappears:

```python
same = dict(use_reactive_limits=False)
compare("without reactive limits", voltages(**same))

same.update(distributed_slack=False, read_slack_bus=False, provider_parameters={
    "slackBusSelectionMode": "NAME", "slackBusesIds": grid.get_generators().bus_id["GEN-69"],
    "newtonRaphsonConvEpsPerEq": "1e-10"})
compare("and all losses at bus 69", voltages(**same))

same.update(twt_split_shunt_admittance=True)
compare("and the same transformer model", voltages(**same))
```

```text
without reactive limits            up to 0.01130 pu different
and all losses at bus 69           up to 0.00172 pu different
and the same transformer model     the same
```

1. **Reactive limits.** PowSyBl keeps generators within their reactive limits, so some of them give up their voltage. MATPOWER, pandapower and
   OpenFlux do that only on request. [More about these limits](/learn/guides/reactive-limits-python).
2. **The slack.** The dispatch in this file is more than 1,000 MW short of the demand. One bus can supply all of that, as in the file, or all
   generators together. [What that changes](/learn/guides/distributed-slack-python).
3. **The transformer model.** A transformer with charging can have it half at each end (pi) or all at one end.
   [More about the pi model](/learn/guides/transformer-tap-y-bus).

We solved the same file in three more programs. They do not fit in one Python environment with the ones above, or are large, so they are not in the notebook:

| Program | Call | With default settings |
|---|---|---|
| VeraGrid 7.0.5 | `vg.power_flow(vg.open_file(FILE))` | the same |
| ANDES 2.0.0 | `andes.load(FILE)`, then `.PFlow.run()` | the same within 0.00000002 pu |
| PyPSA 1.4.0 | `import_from_pypower_ppc`, then `n.pf()` | up to 0.00001 pu different: transformers have a T model; the same with `n.transformers["model"] = "pi"` |

So do not choose by accuracy: on a normal network these programs all solve the same equations. Choose by the studies you need, the
files you have and the language you work in. And in a report, write down the program and these three settings, not only the case.

If your two programs differ and these settings do not explain it, the conversion of the file is the usual suspect. See
[why pandapower and MATPOWER give different results](/learn/guides/pandapower-from-ppc).

## When not to take OpenFlux

- You need **unbalanced phases**: OpenDSS, or the three-phase power flow of pandapower or power-grid-model.
- You need **optimal power flow** in a program: MATPOWER, PowerModels.jl, pandapower or PyPSA. We only have guides that write one,
  [DC](/learn/guides/dc-opf-python) and [AC](/learn/guides/ac-opf-python).
- You need **dynamics**: ANDES.
- You need **short circuits** of a whole network: pandapower, power-grid-model or VeraGrid. We only have a [calculator](/engineer/short-circuit) for small systems.
- You have **HVDC lines** to model or **CGMES files** to read: PowSyBl.
- You need a program that has been used for years by many people. OpenFlux is new. Its results are
  [compared with other programs](https://github.com/d1ff1cult0/OpenFlux/blob/main/validation/README.md) for every change, but that is not the same.

You do not have to choose one, either. OpenFlux takes a pandapower net or a PyPSA network as it is, for example for
[every outage in every hour of a year](/learn/guides/n-1-every-hour), and the rest of your work stays where it was.

## Licences

All of these are free, also for commercial work. They differ in what you must do when you pass on a program that contains them:

| Licence | Programs |
|---|---|
| BSD, MIT or Apache: keep the notice | pandapower, MATPOWER, PyPSA, PowerModels.jl, OpenDSS, OpenFlux |
| MPL 2.0: publish your changes to its own files | PowSyBl, power-grid-model, VeraGrid |
| GPL: publish the source of the whole program | ANDES |

The case files have licences of their own; look in the file or beside it.

Is something here wrong or out of date, or is your program missing? [Tell us](https://github.com/d1ff1cult0/OpenFlux/issues) and we correct it.
