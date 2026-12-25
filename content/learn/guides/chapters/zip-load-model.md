# ZIP loads in a power flow (Python)

A textbook power flow gives every load a fixed power. Real loads change with the voltage: a heater takes less at a low
voltage, a power supply draws more current instead. The ZIP model describes this as a mix of constant impedance (Z), constant
current (I) and constant power (P). This guide adds it to a Newton-Raphson power flow in two lines, and shows on the 33-bus feeder
of Baran and Wu when it matters: whether a lower voltage saves energy or costs energy depends on it, and so does the limit
of the feeder.

## The model

At a voltage of $V$ per unit, a load with rated power $P_0$ takes

$$
P(V) = P_0 \left(a_Z V^2 + a_I V + a_P\right), \qquad a_Z + a_I + a_P = 1,
$$

and the same for $Q$, with shares of its own. At 1 pu it takes $P_0$, whatever the shares.

```sh
pip install openflux-engine scipy --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.17.0
curl -O https://raw.githubusercontent.com/MATPOWER/matpower/master/data/case33bw.m
```

```python
import copy
import numpy as np
import openflux
from openflux.matrices import admittance

case = openflux.load("case33bw.m").to_dict()

def feeder(z, i, times=1.0, voltage=1.0):
    """The feeder with z % constant impedance and i % constant current, `times` its load."""
    doc = copy.deepcopy(case)
    for load in doc["loads"]:
        load["p_mw"] *= times
        load["q_mvar"] *= times
        load.update(const_z_p_percent=z, const_i_p_percent=i, const_z_q_percent=z, const_i_q_percent=i)
    doc["generators"][0]["vm_setpoint_pu"] = voltage
    return openflux.Network.from_dict(doc)

models = {"constant power": (0, 0), "constant current": (0, 100), "constant impedance": (100, 0), "40/30/30 mix": (40, 30)}
for name, shares in models.items():
    s = openflux.solve(feeder(*shares)).summary
    print(f"{name:18}  load {s['load_mw']:.3f} MW, losses {s['branch_losses_mw'] * 1000:5.1f} kW, lowest voltage {s['vm_min_pu']:.4f} pu")
```

```text
constant power      load 3.715 MW, losses 202.7 kW, lowest voltage 0.9131 pu
constant current    load 3.543 MW, losses 176.6 kW, lowest voltage 0.9194 pu
constant impedance  load 3.400 MW, losses 156.9 kW, lowest voltage 0.9245 pu
40/30/30 mix        load 3.531 MW, losses 174.9 kW, lowest voltage 0.9198 pu
```

The voltages of this feeder are below 1 pu everywhere, so every model but constant power takes less than the 3.715 MW in the
file. The shares of the mix are made up. The question which shares to use is at the end.

## Two lines in Newton-Raphson

In a power flow of your own, the load is now part of the function to solve, and its derivative part of the Jacobian. The code below
is for a network with one slack bus and further only loads, like this feeder; the
[complete version](/learn/guides/newton-raphson-python) needs the same two lines, marked here.

```python
def newton(network, z, i, tolerance=1e-10):
    doc = network.to_dict()
    Y = admittance(network).bus.toarray()
    number = {bus["id"]: k for k, bus in enumerate(doc["buses"])}
    S0 = np.zeros(len(Y), dtype=complex)
    for load in doc["loads"]:
        S0[number[load["bus"]]] += complex(load["p_mw"], load["q_mvar"]) / doc["base_mva"]
    z, i = z / 100, i / 100
    vm, va = np.ones(len(Y)), np.zeros(len(Y))          # bus 0 is the slack bus, at 1 pu
    for iteration in range(20):
        V = vm * np.exp(1j * va)
        I = Y @ V
        load = S0 * (z * vm**2 + i * vm + 1 - z - i)                       # 1: the power at this voltage
        error = (V * np.conj(I) + load)[1:]
        if abs(error).max() < tolerance:
            return V, iteration
        unit = V / vm
        by_angle = 1j * np.diag(V) @ np.conj(np.diag(I) - Y * V)
        by_magnitude = np.diag(V) @ np.conj(Y * unit) + np.diag(np.conj(I) * unit)
        by_magnitude += np.diag(S0 * (2 * z * vm + i))                     # 2: and its derivative
        A, B = by_angle[1:, 1:], by_magnitude[1:, 1:]
        step = np.linalg.solve(np.block([[A.real, B.real], [A.imag, B.imag]]), -np.r_[error.real, error.imag])
        va[1:] += step[:len(error)]
        vm[1:] += step[len(error):]

for name, shares in models.items():
    network = feeder(*shares)
    V, iterations = newton(network, *shares)
    print(f"{name:18}  {iterations} iterations, difference with OpenFlux {abs(abs(V) - openflux.solve(network).buses['vm_pu']).max():.0e} pu")
```

```text
constant power      4 iterations, difference with OpenFlux 2e-09 pu
constant current    4 iterations, difference with OpenFlux 8e-10 pu
constant impedance  4 iterations, difference with OpenFlux 5e-10 pu
40/30/30 mix        4 iterations, difference with OpenFlux 8e-10 pu
```

Without the second line the iteration ends at the same answer here, but constant impedance then takes 10 iterations instead of 4: the
Jacobian is only approximately right. For constant impedance there is a third way. It is a shunt, so you can put $S_0^*$ on the diagonal
of the Y-bus and have no load at all.

## Does a lower voltage save energy?

Utilities lower the voltage of a feeder a little to reduce demand: conservation voltage reduction. The *CVR factor* is the percentage by
which demand falls for every percent of voltage. Here the substation goes from 1.05 to 1.00 pu:

```python
for name, shares in models.items():
    high, low = (openflux.solve(feeder(*shares, voltage=v)).summary["generation_mw"] for v in (1.05, 1.00))
    factor = (1 - low / high) / (1 - 1.00 / 1.05)
    print(f"{name:18}  {high:.3f} -> {low:.3f} MW at the substation, CVR factor {factor:5.2f}")
```

```text
constant power      3.896 -> 3.918 MW at the substation, CVR factor -0.12
constant current    3.906 -> 3.720 MW at the substation, CVR factor  1.00
constant impedance  3.922 -> 3.557 MW at the substation, CVR factor  1.95
40/30/30 mix        3.908 -> 3.706 MW at the substation, CVR factor  1.08
```

With constant power the feeder takes *more* from the substation at the lower voltage. The loads take what they always took, at a
higher current, and the losses grow. A study of voltage reduction with constant-power loads can therefore only conclude that it does
not work. With constant current the factor is 1, with constant impedance about 2.

This is about power at one moment. A water heater that gives less heat stays on longer, so the energy
saved over a day is less than the shares of its power suggest.

## The limit of the feeder

With constant power there is a load above which the power flow has no solution, the
[nose of the PV curve](/learn/guides/pv-curve). Multiply the load of the feeder:

```python
print(f"{'times the load':18}" + "".join(f"{times:8}" for times in (1, 2, 3, 4, 6, 10, 20)))
for name, shares in list(models.items())[:3]:
    row = f"{name:18}"
    for times in (1, 2, 3, 4, 6, 10, 20):
        result = openflux.solve(feeder(*shares, times=times), max_iterations=30)
        row += f"{result.summary['vm_min_pu']:8.3f}" if result.converged else "       -"
    print(row)
for name, shares in list(models.items())[:2]:
    print(f"{name}: no solution above {1 + openflux.maximum_loading(feeder(*shares)).lambda_max:.2f} times the load")
```

```text
times the load           1       2       3       4       6      10      20
constant power       0.913   0.808   0.660       -       -       -       -
constant current     0.919   0.839   0.758   0.676   0.513   0.181       -
constant impedance   0.924   0.858   0.799   0.746   0.655   0.519   0.321
constant power: no solution above 3.62 times the load
constant current: no solution above 12.16 times the load
```

The numbers are the lowest voltage in per unit. For constant impedance there is always a solution: the network is then linear, and
a heavier load only pulls the voltage towards zero. That does not make such a feeder safe, as 0.75 pu is useless to any customer. It
shows that voltage collapse is not a property of the network alone, but of the network and the way its loads respond. In the seconds after a
disturbance many loads behave like impedances. Tap changers and thermostats then bring the power back, and with it the limit of
constant power.

## In pandapower, PSS/E and the browser

- **pandapower** has the same four columns in `net.load`, and `runpp` uses them by default. `openflux.pandapower` does too, in
  power flows, [N-1](/learn/guides/n-1-python) and [time series](/learn/guides/pandapower-time-series). There is one difference:
  if loads with *different* shares are at one bus, pandapower 3.5 applies the plain mean of the shares to all power at that bus, whatever the
  size of the loads ([reported](https://github.com/e2nIEE/pandapower/issues/3187)). OpenFlux lets each load follow its own.
- **PSS/E** files give each load `PL, QL` (constant power), `IP, IQ` (constant current) and `YP, YQ` (constant admittance), in MW and Mvar at
  1 pu. [The import](/learn/guides/psse-raw) keeps all three.
- **MATPOWER** case files have only constant power, with shares for the whole system as an option of the solver.
- **In the browser**, choose a bus with a load in the Grid workbench, and a *Model* for the load.

## Which shares to use

There is no standard answer, and the shares of `P` and `Q` differ. The usual source is measurements:
[Experimental determination of the ZIP coefficients for modern residential, commercial, and industrial loads](https://doi.org/10.1109/TPWRD.2013.2285096)
varied the voltage of appliances in a laboratory and combined them into classes of customers. Fitted shares can be negative or above
100 %, as long as they add up to 100 %. Such a fit describes the range of voltages that was measured, and nothing outside it.

If you have no data, compute both ends, constant power and constant impedance, and report whether your conclusion survives. For the
lowest voltage of this feeder that is 0.913 against 0.925 pu, a detail. For voltage reduction it is the whole answer.

::tool[Give the loads of a network another model and watch the voltages]{href="/engineer/grid?case=of_2bus"}
