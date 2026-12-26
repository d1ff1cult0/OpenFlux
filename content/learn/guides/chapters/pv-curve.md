# How to draw a PV curve and find the maximum loading

A PV curve shows the voltage at a bus while the load of the network grows. It
ends at the *nose*: the largest load for which the power flow still has a
solution. To draw it, use a continuation power flow. Repeating ordinary power
flows with a growing load does not work, because Newton's method fails near the
nose as well as beyond it.

![PV curves of bus 5 in the IEEE 14-bus network. With all branches in service the voltage falls from 0.967 pu at 259 MW to 0.652 pu at the nose at 943 MW. Without branch 1-2 it falls from 0.923 pu to 0.857 pu at 296 MW.](pv-curve-case14.svg "Voltage at bus 5 of the IEEE 14-bus network while all loads and generators grow together, up to the nose. Computed with OpenFlux.")

## In the browser

Open the Simulation lab, choose the experiment *Maximum loading* and press Run.
The link below does both for the IEEE 14-bus network. With *Import* you use a
MATPOWER, PSS/E or OpenFlux file of your own; it stays in your browser.

::tool[Draw the PV curve of the IEEE 14-bus network]{href="/engineer/lab?case=pglib_case14_ieee&experiment=maximum-loading&direction=load_and_generation&run=1"}

## In Python

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
pip install matplotlib
```

The package is called `openflux-engine` and imported as `openflux`.

```python
import openflux

net = openflux.load("example:ieee14")      # or your own file
limit = openflux.maximum_loading(net)

print(f"{limit.curve_load_mw[0]:.0f} MW now, {limit.curve_load_mw[-1]:.0f} MW at the nose")
print(f"loads can grow to {1 + limit.lambda_max:.3f} times their value")
print("voltage falls fastest at bus", limit.critical_bus)
```

```text
259 MW now, 943 MW at the nose
loads can grow to 3.643 times their value
voltage falls fastest at bus 5
```

`curve_vm_pu` has a row per point of the curve and a column per bus, so the plot
is one line:

```python
import matplotlib.pyplot as plt

bus = list(limit.buses["id"]).index(5)
plt.plot(limit.curve_load_mw, limit.curve_vm_pu[:, bus])
plt.xlabel("total load (MW)")
plt.ylabel("voltage at bus 5 (pu)")
plt.savefig("pv-curve.png")
```

To see what an outage does, take a branch out and trace the curve again:

```python
document = net.to_dict()
document["branches"][0]["in_service"] = False      # branch 1-2
weaker = openflux.maximum_loading(openflux.Network.from_dict(document))
print(f"{weaker.curve_load_mw[-1]:.0f} MW at the nose without branch 1-2")
```

```text
296 MW at the nose without branch 1-2
```

The command does the same without Python: `openflux cpf example:ieee14`, and
with `--format csv` it writes the curve as a table.

## What grows?

The answer depends on what you let grow. By default all loads and all generators
grow by the same factor. With `direction="load_only"` only the loads grow, and
the slack bus supplies the difference:

```python
only_load = openflux.maximum_loading(net, "load_only")
print(f"{only_load.curve_load_mw[-1]:.0f} MW at the nose")
```

```text
934 MW at the nose
```

The reactive power of the loads grows along with the active power in both cases.
State the direction next to every result.

## Limits of the method

- **The loads are taken as constant power.** [With constant current or impedance](/learn/guides/zip-load-model) the nose lies
  much further away, or there is none.
- **The nose is not the operating limit.** In this network the lowest voltage falls
  below its limit of 0.94 pu just above 1.36 times the load, long before the nose.
- **Reactive limits are not enforced along the curve.** Generators hold their voltage
  with any amount of reactive power. Real ones cannot, so the true limit is lower ([with an example](/learn/guides/reactive-limits-python)).
- **It is a steady-state result.** Tap changers, load dynamics and protection are not
  in it.

For an estimate with reactive limits, solve a series of power flows with a growing load:

```python
import numpy as np

factors = np.arange(1.0, 1.2, 0.01)
grown = lambda table, field: np.outer(factors, [row[field] for row in net.to_dict()[table]])
steps = openflux.solve_scenarios(
    net,
    load_p_mw=grown("loads", "p_mw"),
    load_q_mvar=grown("loads", "q_mvar"),
    generator_p_mw=grown("generators", "p_mw"),
    enforce_q_limits=True,
)
solved = steps.converged
print(f"last solution at {factors[solved][-1]:.2f}, then {steps.status[~solved][0]}")
```

```text
last solution at 1.09, then not_converged
```

At 1.09 times the load four of the five generators are at their highest reactive power, among them the slack
bus, whose voltage has dropped to 0.994 pu. Only the generator at bus 8 still holds its voltage. It reaches its limit too
just above 1.095 times the load, and there the solutions end. Trying every combination of generators at a limit gives the same end.
The limits in this version of the network are narrow, but the difference with 3.64 shows how much the
assumption matters.

The equations behind the curve, with a worked example, are in the lesson
[Security and voltage collapse](/learn/power-flow-fundamentals/security). For the reactive margin of one bus, draw a
[QV curve](/learn/guides/qv-curve-python).
