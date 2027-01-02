# Why the starting point matters: the load-flow fractal

A power flow usually has more than one solution, and Newton-Raphson finds the one its starting point leads
to. For a network of two buses you can draw a map of that: try every starting voltage and
colour it by where the iteration ends. The border between the colours is a fractal.

::interactive[A load P + jQ behind a line of 0.02 + j0.2 pu from a source of 1 pu. Every point is a starting voltage at the load. Select one to see the steps from there, and double-click to zoom in.]{component="newton-map" p=1 q=0.3}

## What the map shows

With a load of 1 + j0.3 pu, the load bus can have a voltage of 0.885 pu or of 0.237 pu. Both
satisfy the equations. Networks operate at the high one; at the low one the same power
takes a current almost four times as large. They are the upper and lower half of
the [PV curve](/learn/guides/pv-curve).

- **The flat start**, 1 pu at 0 degrees, lies well inside the area of the high solution. That is
  why it is the usual choice.
- **Close to a solution** a few iterations are enough. Elsewhere the Jacobian can be almost singular; the
  correction is then huge, and the next point lies far away.
- **At the border** the smallest change of the start can change where it ends. Zoom in: the
  pattern keeps returning at every scale. Copy link keeps the spot that you found.
- **With more load** the two solutions approach each other. Raise P: at the nose of the PV curve they meet, and
  beyond it no starting point leads anywhere.

J. S. Thorp and S. A. Naqavi described these pictures in *Load-flow fractals draw clues to erratic
behavior*, IEEE Computer Applications in Power 10(1), 1997
([publisher](https://doi.org/10.1109/67.560872)).

## It happens in real programs too

The voltages in a case file are the starting point of many programs. Here they are poor on purpose:

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.23.0
pip install matplotlib
```

```python
import openflux

def two_buses(magnitude, angle):
    return openflux.Network.from_dict({
        "format": "openflux.network", "version": 0, "name": "two buses", "base_mva": 100,
        "buses": [
            {"id": 1, "kind": "slack", "base_kv": 110, "vm_pu": 1, "va_deg": 0},
            {"id": 2, "kind": "pq", "base_kv": 110, "vm_pu": magnitude, "va_deg": angle},
        ],
        "branches": [{"from": 1, "to": 2, "r_pu": 0.02, "x_pu": 0.2}],
        "generators": [{"bus": 1, "p_mw": 0, "vm_setpoint_pu": 1}],
        "loads": [{"bus": 2, "p_mw": 100, "q_mvar": 30}],
        "shunts": [],
    })

for start in [(1, 0), (0.4, -60), (0.3, 40)]:
    result = openflux.solve(two_buses(*start), max_iterations=30)
    print(start, result.status, *([f"{result.buses['vm_pu'][1]:.3f} pu"] if result.converged else []))
```

```text
(1, 0) converged 0.885 pu
(0.4, -60) converged 0.237 pu
(0.3, 40) diverged
```

The second start converges without a complaint, to a voltage no network runs at. The third would reach a
solution on the map, but by way of a negative voltage magnitude, and OpenFlux stops there. So do this:

- Use a flat start (`flat_start=True`) or the solution of a similar case, not voltages of unknown origin.
- Look at the lowest voltage of a solution. A bus far below 0.8 pu in a network that is otherwise normal
  points to the wrong solution, or to an error in the data.
- If the iteration diverges from a flat start, try less load first. Convergence at 80 % and not at 100 %
  suggests that the load is beyond the nose; a [maximum loading](/learn/guides/pv-curve) tells you.

## Draw it yourself

All starting points are independent, so NumPy can iterate them together. This computes 1,400 by 800
starts:

```python
import matplotlib.pyplot as plt
import numpy as np

admittance = 1 / (0.02 + 0.2j)
load = 1 + 0.3j
angle, magnitude = np.meshgrid(np.radians(np.linspace(-180, 180, 1400)), np.linspace(0.002, 1.6, 800))
iterations = np.full(angle.shape, np.nan)

with np.errstate(all="ignore"):
    for k in range(40):
        unit = np.exp(1j * angle)
        voltage = magnitude * unit
        current = admittance * (voltage - 1)
        error = voltage * np.conj(current) + load
        iterations[(abs(error) < 1e-8) & np.isnan(iterations)] = k
        # The four elements of the Jacobian, as two complex numbers.
        da = -1j * voltage * np.conj(admittance)
        dm = unit * np.conj(current) + voltage * np.conj(admittance * unit)
        determinant = da.real * dm.imag - dm.real * da.imag
        active = np.isnan(iterations)
        angle[active] -= ((error.real * dm.imag - dm.real * error.imag) / determinant)[active]
        magnitude[active] -= ((da.real * error.imag - da.imag * error.real) / determinant)[active]

high = abs(magnitude) > 0.56  # halfway between the solutions
shade = np.clip(1 - (iterations - 3) / 16, 0.2, 1)
picture = np.where(high[..., None], (0.36, 0.80, 0.77), (0.96, 0.66, 0.19)) * shade[..., None]
plt.imsave("fractal.png", np.nan_to_num(picture), origin="lower")
print(f"{100 * high.mean():.0f} % of the starts end at the high voltage")
```

```text
21 % of the starts end at the high voltage
```

Change `load`, or the impedance, and look at what moves. The iteration in full, for networks of any
size, is in [Write a Newton-Raphson power flow in Python](/learn/guides/newton-raphson-python).
