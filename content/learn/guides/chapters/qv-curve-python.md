# QV curve and reactive margin in Python

A QV curve shows how much more reactive load a bus can take before the voltage collapses. You get it with ordinary power flows: put a synchronous
condenser without limits at the bus, step its voltage set point down, and note the Mvar it has to supply. The lowest point of the curve is the reactive margin.

![QV curves of bus 14 in the IEEE 14-bus network at four loads. The lowest point is at -101 Mvar for the load as it is, -80 Mvar at twice the load, -53 Mvar at three times, and touches zero at 3.64 times.](qv-curve-case14.svg "Mvar that a condenser at bus 14 has to supply to hold each voltage, for the load as it is and for higher loads. The dots are the reactive margins. IEEE 14-bus network, computed with OpenFlux.")

## Draw the curve

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.21.0
pip install matplotlib
```

```python
import numpy as np
import openflux

net = openflux.load("example:ieee14")            # or "case.m", "case.raw"

def grown(factor=1.0):
    """The network with all loads and generators multiplied, as a document that can be changed."""
    document = net.to_dict()
    for load in document["loads"]:
        load["p_mw"] *= factor
        load["q_mvar"] *= factor
    for generator in document["generators"]:
        generator["p_mw"] *= factor
    return document

def qv_curve(document, bus, voltages):
    """Mvar that a condenser at `bus` supplies to hold each of the voltages."""
    next(b for b in document["buses"] if b["id"] == bus)["kind"] = "pv"
    document["generators"].append({"bus": bus, "p_mw": 0, "q_mvar": 0, "vm_setpoint_pu": 1, "q_min_mvar": -9999,
                                   "q_max_mvar": 9999, "p_min_mw": 0, "p_max_mw": 0, "in_service": True})
    set_points = np.tile([g["vm_setpoint_pu"] for g in document["generators"]], (len(voltages), 1))
    set_points[:, -1] = voltages
    result = openflux.solve_scenarios(openflux.Network.from_dict(document), generator_vm_pu=set_points,
                                      outputs=["generator_q_mvar"])
    return result.generator_q_mvar[:, -1]        # NaN where there is no solution

voltages = np.arange(1.10, 0.35, -0.01)
q = qv_curve(grown(), 14, voltages)
lowest = np.nanargmin(q)
print(f"reactive margin {-q[lowest]:.1f} Mvar, at {voltages[lowest]:.2f} pu")
```

```text
reactive margin 100.7 Mvar, at 0.50 pu
```

The condenser fixes the voltage, so the power flow also converges to the left of the lowest point, where an ordinary one would fail. To plot it:

```python
import matplotlib.pyplot as plt

plt.plot(voltages, q)
plt.axhline(0, color="0.5", lw=1)
plt.xlabel("voltage at bus 14 (pu)")
plt.ylabel("Mvar from the condenser")
plt.savefig("qv-curve.png")
```

## Read the curve

```python
now = openflux.solve(net).buses["vm_pu"][13]     # bus 14 is the last one
print(f"without the condenser the voltage is {now:.3f} pu, on the curve {np.interp(0, q[lowest::-1], voltages[lowest::-1]):.3f} pu at 0 Mvar")
print(f"to hold 1.00 pu the bus needs {q[np.argmin(abs(voltages - 1))]:.1f} Mvar")
```

```text
without the condenser the voltage is 0.963 pu, on the curve 0.963 pu at 0 Mvar
to hold 1.00 pu the bus needs 17.2 Mvar
```

- **Where the curve crosses zero** the condenser does nothing. That is the present voltage.
- **To the right of the lowest point** more Mvar gives a higher voltage. That is normal, stable operation. The slope is the
  [voltage sensitivity](/learn/guides/voltage-sensitivity-python) dQ/dV.
- **The lowest point** is the most that can be taken from the bus. To its left, more Mvar goes with a lower voltage: unstable.
- **Above zero** you can read the size of a capacitor or condenser for a wanted voltage.

If the lowest point is above zero, the network has no solution without support, and the curve says how many Mvar are missing.

Check the margin the direct way: add a reactive load at bus 14 until the power flow has no solution.

```python
def largest_load(steps, **options):
    document = grown()
    document["loads"].append({"bus": 14, "p_mw": 0, "q_mvar": 0, "in_service": True})
    table = np.tile([load["q_mvar"] for load in document["loads"]], (len(steps), 1))
    table[:, -1] = steps
    result = openflux.solve_scenarios(openflux.Network.from_dict(document), load_q_mvar=table, max_iterations=50, **options)
    return steps[result.converged].max()

steps = np.arange(0.5, 120, 0.5)
print("any reactive power from generators:", largest_load(steps), "Mvar")
print("with the limits of the generators: ", largest_load(steps, enforce_q_limits=True), "Mvar")
```

```text
any reactive power from generators: 100.5 Mvar
with the limits of the generators:  21.0 Mvar
```

The first number confirms the curve. The second is the one to remember: **the usual QV curve lets all other generators supply any reactive power.** In this version of
the network their limits are narrow, and a fifth of the margin is left. At 21 Mvar four of the five generators are at their limit, the slack bus included, and only the one at bus 8
still holds its voltage. Trying every combination of generators at a limit gives the same end. How a power flow finds out which ones are at a limit
is in [Generator reactive limits](/learn/guides/reactive-limits-python).

## QV curve or PV curve?

They are two cuts through the same thing. A [PV curve](/learn/guides/pv-curve) raises the load and watches the voltage. A QV curve keeps the load and tests one bus. At the nose of the PV curve the
reactive margin is zero:

```python
limit = openflux.maximum_loading(net)
nose = 1 + limit.lambda_max
load = limit.curve_load_mw / limit.curve_load_mw[0]
for factor in (1, 2, 3, nose):
    q = qv_curve(grown(factor), 14, voltages)
    k = np.nanargmin(q)
    crossing = np.interp(0, q[k::-1], voltages[k::-1])
    print(f"{factor:.2f} times the load: margin {-q[k]:5.1f} Mvar, "
          f"voltage {crossing:.3f} pu (PV curve {np.interp(factor, load, limit.curve_vm_pu[:, 13]):.3f})")
```

```text
1.00 times the load: margin 100.7 Mvar, voltage 0.963 pu (PV curve 0.963)
2.00 times the load: margin  80.4 Mvar, voltage 0.893 pu (PV curve 0.893)
3.00 times the load: margin  52.8 Mvar, voltage 0.793 pu (PV curve 0.793)
3.64 times the load: margin  -0.1 Mvar, voltage 0.630 pu (PV curve 0.632)
```

The -0.1 is 0 but for the steps of 0.01 pu. Use the PV curve to find how much more power a region can take. Use the QV curve to compare buses, or to size reactive support at one of them.

## Limits

- All loads are constant power. With [loads that depend on the voltage](/learn/guides/zip-load-model) the margin is usually larger.
- The curve at 0.5 pu is a calculation, not a situation: motors and protection act long before that.
- A margin belongs to one bus and one situation. Repeat it after the worst outages: take the branch out with `"in_service": False` in the document.

PYPOWER, with the same condenser in the case, gives the four curves within 0.00001 Mvar. The theory of voltage collapse is in the lesson
[Security and voltage collapse](/learn/power-flow-fundamentals/security).

::tool[Draw the PV curve of this network in the browser]{href="/engineer/lab?case=pglib_case14_ieee&experiment=maximum-loading&direction=load_and_generation&run=1"}
