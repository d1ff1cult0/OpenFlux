# Voltage sensitivity in Python: dV/dP and dV/dQ from the Jacobian

How much does the voltage rise if a solar plant feeds in 1 MW more, and how much reactive power
brings it back? For small changes the answer is in the Jacobian of the power flow. This guide takes it
out for the 33-bus feeder of Baran and Wu, checks it against power flows, compares it with the
estimate from R and X that you can make by hand, and shows where the straight line stops to hold.

```sh
pip install openflux-engine scipy pandapower --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.21.0
curl -O https://raw.githubusercontent.com/MATPOWER/matpower/master/data/case33bw.m
```

## Invert the Jacobian

Newton's method solves $J\,\Delta x = \Delta S$: the Jacobian $J$ says how the power at the buses
changes with the angles and voltages. Its inverse says the opposite, how angles and voltages
change with the power that enters:

$$
\begin{bmatrix} \Delta\theta \\ \Delta V \end{bmatrix}
= J^{-1}
\begin{bmatrix} \Delta P \\ \Delta Q \end{bmatrix}
$$

The lower half of $J^{-1}$ has dV/dP on the left and dV/dQ on the right:

```python
import numpy as np
import openflux
from openflux.matrices import jacobian

net = openflux.load("case33bw.m")
base = openflux.solve(net)
J = jacobian(net, base)
inverse = np.linalg.inv(J.matrix.toarray()) / net.base_mva    # per MW instead of per unit

n = len(J.angle_buses)
dv_dp, dv_dq = inverse[n:, :n], inverse[n:, n:]
print(dv_dp.shape, dv_dq.shape)

at = list(base.buses["id"][J.magnitude_buses]).index(18)      # the end of the feeder
print(f"dV/dP {dv_dp[at, at]:.4f} pu per MW, dV/dQ {dv_dq[at, at]:.4f} pu per Mvar")
```

```text
(32, 32) (32, 32)
dV/dP 0.0799 pu per MW, dV/dQ 0.0646 pu per Mvar
```

There are 32 rows, not 33: the voltage of the slack bus is fixed. In a network with generators that hold
their voltage, their buses have no row for V either, and the rows for the angles and the
voltages are not the same buses. `voltage_sensitivities` keeps track of that. It
gives a table with every bus and has zeros where the voltage is held:

```python
from openflux.matrices import voltage_sensitivities

s = voltage_sensitivities(net, base)
position = {number: i for i, number in enumerate(base.buses["id"])}
end = position[18]
print(s.vm_p.shape, f"{s.vm_p[end, end]:.4f} {s.vm_q[end, end]:.4f}")
```

```text
(33, 33) 0.0799 0.0646
```

## Check it with a power flow

Add a plant at bus 18 and solve again. Generation is a load with the other sign:

```python
def voltage(p_mw, q_mvar=0.0, bus=18):
    """Voltage at the bus with a plant there."""
    document = net.to_dict()
    document["loads"].append({"bus": bus, "p_mw": -p_mw, "q_mvar": -q_mvar, "in_service": True})
    result = openflux.solve(openflux.Network.from_dict(document))
    return result.buses["vm_pu"][position[bus]]

v0 = voltage(0)
print(f"without a plant: {v0:.4f} pu")
for p in (0.01, 0.1, 0.5, 1, 2):
    print(f"{p:>5} MW: {voltage(p) - v0:+.4f} pu, straight line {p * s.vm_p[end, end]:+.4f}")
```

```text
without a plant: 0.9131 pu
 0.01 MW: +0.0008 pu, straight line +0.0008
  0.1 MW: +0.0079 pu, straight line +0.0080
  0.5 MW: +0.0378 pu, straight line +0.0399
    1 MW: +0.0719 pu, straight line +0.0799
    2 MW: +0.1322 pu, straight line +0.1598
```

For 0.01 MW it is exact. At 1 MW, more than a quarter of the load of the feeder, the straight line is 11 %
too high, and at 2 MW 21 %. The higher the voltage, the less one MW more
does. So a sensitivity finds the buses that matter and the size of an effect; for a
limit, solve the power flow with the plant in it.

## The estimate by hand

On a feeder without loops there is a formula that needs no matrix:

$$
\Delta V_i \approx \frac{R\,\Delta P + X\,\Delta Q}{V}
$$

R and X are the sums over the lines that the paths from the substation to bus $i$ and to the plant
have in common. Here they are, next to the values from the Jacobian:

```python
lines = {b["to"]: b for b in net.to_dict()["branches"] if b["in_service"]}

def path(bus):
    """The buses at the end of every line between the substation and this bus."""
    found = set()
    while bus in lines:
        found.add(bus)
        bus = lines[bus]["from"]
    return found

print("plant at bus 18      dV/dP by hand   Jacobian    dV/dQ by hand   Jacobian")
for bus in (6, 18, 25, 33):
    shared = path(bus) & path(18)
    r, x = (sum(lines[k][name] for k in shared) / net.base_mva for name in ("r_pu", "x_pu"))
    i = position[bus]
    v = base.buses["vm_pu"][i]
    print(f"voltage at bus {bus:>2} {r / v:>15.4f} {s.vm_p[i, end]:>10.4f} {x / v:>16.4f} {s.vm_q[i, end]:>10.4f}")
```

```text
plant at bus 18      dV/dP by hand   Jacobian    dV/dQ by hand   Jacobian
voltage at bus  6          0.0141     0.0162           0.0091     0.0102
voltage at bus 18          0.0756     0.0799           0.0625     0.0646
voltage at bus 25          0.0038     0.0044           0.0019     0.0023
voltage at bus 33          0.0146     0.0168           0.0094     0.0106
```

By hand it comes out 3 to 20 % too low, because it leaves out that a higher voltage and other
losses change the flows as well. But it shows what counts: how much of the path two buses share.
Bus 25 is on another branch and hardly notices the plant. Bus 33 shares the way as far as bus 6
and gets nearly the same as bus 6.

## How much reactive power cancels the rise?

Set $\Delta V = 0$ and the ratio of the two sensitivities remains. Because the line is not straight, repeat
it from the new point, which is Newton's method for one unknown:

```python
p, q = 1.0, 0.0
for step in range(4):
    v = voltage(p, q)
    print(f"Q = {q:+.4f} Mvar: {v - v0:+.5f} pu")
    q += (v0 - v) / s.vm_q[end, end]
print(f"power factor {p / np.hypot(p, q):.2f}")
```

```text
Q = +0.0000 Mvar: +0.07195 pu
Q = -1.1140 Mvar: -0.00435 pu
Q = -1.0466 Mvar: +0.00092 pu
Q = -1.0609 Mvar: -0.00019 pu
power factor 0.69
```

One MW needs about one Mvar to leave the voltage where it was. That is a power factor of 0.69, while
inverters usually go to 0.90 or 0.95. The reason is in the table above: in this feeder R is larger than X,
so active power has more effect on the voltage than reactive power. Reactive power alone does not solve
a voltage rise in such networks, and it adds losses.

In a transmission network it is the other way around:

```python
grid = openflux.load("example:ieee118")
solved = openflux.solve(grid)
t = voltage_sensitivities(grid, solved)
free = np.flatnonzero(solved.buses["kind"] == "pq")          # buses without voltage control
own_p, own_q = t.vm_p[free, free], t.vm_q[free, free]
print(f"{len(free)} buses, median dV/dP {np.median(own_p):.5f}, dV/dQ {np.median(own_q):.5f} pu per MW or Mvar")
weakest = free[own_q.argmax()]
print(f"weakest: bus {solved.buses['id'][weakest]}, {own_q.max():.5f} pu per Mvar")
```

```text
64 buses, median dV/dP 0.00013, dV/dQ 0.00040 pu per MW or Mvar
weakest: bus 117, 0.00145 pu per Mvar
```

A high dV/dQ marks a bus far from anything that holds the voltage. It grows without bound at the
nose of the [PV curve](/learn/guides/pv-curve), where the Jacobian becomes singular.

## With a pandapower net

`from_pandapower` takes a net over, and the tables have the bus numbers of the net. The
feeder is in pandapower too, where counting starts at 0, so bus 18 is 17:

```python
import pandapower.networks as nw
from openflux.pandapower import from_pandapower

case = from_pandapower(nw.case33bw())
tables = case.voltage_sensitivities()
print(tables.vm_q.loc[[5, 17, 24, 32], 17].round(4).to_dict())
```

```text
{5: 0.0102, 17: 0.0646, 24: 0.0023, 32: 0.0106}
```

To get $J$ itself from pandapower, use `net._ppc["internal"]["J"]` after `runpp`. It is in per unit of
`net.sn_mva`, and its rows are in an order of its own: the buses with voltage control first, then the others.

## What to look out for

- **Which buses hold their voltage** decides the result. A plant with voltage control at the same bus makes dV/dQ
  zero, until it reaches its reactive limit.
- **Loads that depend on the voltage** damp a change and belong in the Jacobian. `openflux.matrices`
  has them in from version 0.13.0; before, it left them out. If you [write your own](/learn/guides/zip-load-model),
  add their slopes.
- **The slack bus** delivers what the change needs. With PV buses in the network, dV/dP depends on where
  it is.
- **Tap changers** react to a change of the voltage after some time. The sensitivities are for taps that stay.

For limits instead of slopes, [connection capacity](/learn/guides/connection-capacity) gives the MW that every
bus can take, with full power flows, and [hosting capacity](/learn/guides/hosting-capacity) does it
for many plants at once.

::tool[Give a generator in the IEEE 14-bus network a fixed reactive power, and see the voltages]{href="/engineer/grid?case=pglib_case14_ieee&add=g14&set=g6p:10,g6q:-5,n14k:1"}

Where the Jacobian comes from is in the lesson
[The power-flow problem](/learn/power-flow-fundamentals/power-flow), and
[Write a Newton-Raphson power flow in Python](/learn/guides/newton-raphson-python) builds it.
