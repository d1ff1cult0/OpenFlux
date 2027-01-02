# Transient stability in Python: the swing equation of the 9-bus system

A short circuit near a power plant must be switched off within a few tenths of a second, or the generator loses synchronism. This guide finds out how many, for every line of the
WSCC 9-bus system with its three generators: a power flow, a reduction of the network to the machines, and the swing equation in NumPy. For one machine against a strong grid,
the [critical clearing time calculator](/engineer/transient-stability) shows the same with equal areas.

## The network and its machines

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.23.0
```

This is the system that Anderson and Fouad use in *Power System Control and Stability*, with three plants, three loads and a 230 kV ring, in per unit on 100 MVA:

```python
import numpy as np
import openflux

#            from to  r       x       b
branches = [(1, 4, 0,      0.0576, 0),
            (2, 7, 0,      0.0625, 0),
            (3, 9, 0,      0.0586, 0),
            (4, 5, 0.0100, 0.0850, 0.176),
            (4, 6, 0.0170, 0.0920, 0.158),
            (5, 7, 0.0320, 0.1610, 0.306),
            (6, 9, 0.0390, 0.1700, 0.358),
            (7, 8, 0.0085, 0.0720, 0.149),
            (8, 9, 0.0119, 0.1008, 0.209)]
loads = {5: 125 + 50j, 6: 90 + 30j, 8: 100 + 35j}       # MW + j Mvar
kv = {1: 16.5, 2: 18.0, 3: 13.8}
setpoint = {1: (0, 1.040), 2: (163, 1.025), 3: (85, 1.025)}      # MW and voltage of buses 1, 2 and 3

H = np.array([23.64, 6.40, 3.01])            # s
xd = np.array([0.0608, 0.1198, 0.1813])      # transient reactance
f = 60
n, g = 9, 3                                  # the machines are at the first three buses

def matpower(setpoint):
    bus = [f"{i} {3 if i == 1 else 2 if i <= g else 1} {loads.get(i, 0).real} {loads.get(i, 0).imag} 0 0 1 1 0 {kv.get(i, 230)} 1 1.1 0.9;" for i in range(1, n + 1)]
    gen = [f"{i} {p} 0 300 -300 {v} 100 1 500 0;" for i, (p, v) in setpoint.items()]
    branch = [f"{a} {b} {r} {x} {c} 0 0 0 0 0 1 -360 360;" for a, b, r, x, c in branches]
    return "\n".join(["function mpc = wscc9", "mpc.version = '2';", "mpc.baseMVA = 100;", "mpc.bus = [", *bus, "];", "mpc.gen = [", *gen, "];", "mpc.branch = [", *branch, "];", ""])

def power_flow(setpoint):
    with open("wscc9.m", "w") as file:
        file.write(matpower(setpoint))
    result = openflux.solve(openflux.load("wscc9.m"))
    assert result.converged
    V = result.buses["vm_pu"] * np.exp(1j * np.radians(result.buses["va_deg"]))
    return V, (result.generators["p_mw"] + 1j * result.generators["q_mvar"]) / 100

V, power = power_flow(setpoint)
for i in range(g):
    print(f"generator {i + 1}: {100 * power[i].real:6.1f} MW {100 * power[i].imag:6.1f} Mvar at {abs(V[i]):.3f} pu, {np.degrees(np.angle(V[i])):.2f} degrees")
```

```text
generator 1:   71.6 MW   27.0 Mvar at 1.040 pu, 0.00 degrees
generator 2:  163.0 MW    6.7 Mvar at 1.025 pu, 9.28 degrees
generator 3:   85.0 MW  -10.9 Mvar at 1.025 pu, 4.66 degrees
```

The *classical model* of a generator is a constant voltage $E$ behind the transient reactance $x_d'$. The power flow gives it, and its angle is that of the rotor:

$$
E = V + j x_d' I, \qquad I = \left(\frac{S}{V}\right)^*
$$

```python
def behind_reactance(V, power):
    return V[:g] + 1j * xd * np.conj(power / V[:g])

E = behind_reactance(V, power)
print("E    ", abs(E).round(4), "pu")
print("angle", np.degrees(np.angle(E)).round(2), "degrees")
```

```text
E     [1.0566 1.0502 1.017 ] pu
angle [ 2.27 19.73 13.17] degrees
```

## Only the machines are left

With the loads as constant admittances, no current enters the network except at the three voltages $E$. The nine buses can be eliminated
([Kron reduction](/learn/guides/y-bus-python)), which leaves a 3 × 3 matrix. A three-phase fault is a bus with voltage zero: its row and column go away.

```python
def reduced(V, out=None, fault=None):
    """Admittance matrix between the machines, with a branch out or a bus on the ground."""
    Y = np.zeros((n, n), dtype=complex)
    for k, (a, b, r, x, c) in enumerate(branches):
        if k == out:
            continue
        y = 1 / complex(r, x)
        Y[a-1, a-1] += y + 0.5j * c
        Y[b-1, b-1] += y + 0.5j * c
        Y[a-1, b-1] -= y
        Y[b-1, a-1] -= y
    for bus, s in loads.items():
        Y[bus-1, bus-1] += np.conj(s) / 100 / abs(V[bus-1])**2
    ym = 1 / (1j * xd)
    Y[range(g), range(g)] += ym
    link = np.zeros((n, g), dtype=complex)
    link[range(g), range(g)] = -ym
    keep = [i for i in range(n) if i + 1 != fault]
    return np.diag(ym) - link[keep].T @ np.linalg.solve(Y[np.ix_(keep, keep)], link[keep])

line = 5                                     # the line from 5 to 7
print("before\n", reduced(V).round(3))
print("fault at bus 7\n", reduced(V, fault=7).round(3))
print("line 5-7 open\n", reduced(V, out=line).round(3))
```

```text
before
 [[0.845-2.988j 0.287+1.513j 0.21 +1.226j]
 [0.287+1.513j 0.42 -2.724j 0.213+1.088j]
 [0.21 +1.226j 0.213+1.088j 0.277-2.368j]]
fault at bus 7
 [[0.657-3.816j 0.   +0.j    0.07 +0.631j]
 [0.   +0.j    0.   -5.485j 0.   +0.j   ]
 [0.07 +0.631j 0.   +0.j    0.174-2.796j]]
line 5-7 open
 [[1.139-2.297j 0.129+0.706j 0.182+1.064j]
 [0.129+0.706j 0.374-2.015j 0.192+1.207j]
 [0.182+1.064j 0.192+1.207j 0.269-2.352j]]
```

During the fault generator 2 has no connection to anything: it is right behind a transformer on the bus that is on the ground. All of its 163 MW go into speeding up.

## The swing equation

Every rotor follows $\frac{H_i}{\pi f}\,\ddot\delta_i = P_{m,i} - P_{e,i}$, and the electrical power follows from the reduced matrix. This integrates it with the fourth-order Runge-Kutta
method, for many faults at once. The step in which the fault is cleared is split, so the clearing time does not have to be a multiple of the step:

```python
def electrical(Y, E, delta):
    e = abs(E) * np.exp(1j * delta)
    return (e * np.conj((Y @ e[..., None])[..., 0])).real

def swing(E, during, after, clearing, seconds=3.0, dt=0.002):
    """Angles of the machines (time, fault, machine)."""
    before = electrical(reduced(V), E, np.angle(E))
    def advance(delta, speed, Y, h):
        push = lambda d: (before - electrical(Y, E, d)) * np.pi * f / H
        a1 = push(delta)
        v2 = speed + h / 2 * a1
        a2 = push(delta + h / 2 * speed)
        v3 = speed + h / 2 * a2
        a3 = push(delta + h / 2 * v2)
        v4 = speed + h * a3
        a4 = push(delta + h * v3)
        return delta + h / 6 * (speed + 2 * v2 + 2 * v3 + v4), speed + h / 6 * (a1 + 2 * a2 + 2 * a3 + a4)

    clearing = np.asarray(clearing, dtype=float)
    delta = np.tile(np.angle(E), (len(during), 1))
    speed = np.zeros_like(delta)
    angles = [delta]
    for k in range(round(seconds / dt)):
        h = np.clip(clearing - k * dt, 0, dt)[:, None]
        delta, speed = advance(delta, speed, during, h)
        delta, speed = advance(delta, speed, after, dt - h)
        angles.append(delta)
    return np.array(angles)

def spread(angles):
    """Largest angle between two machines, per fault."""
    return np.degrees(np.ptp(angles, axis=2)).max(axis=0)

times = [0.10, 0.16, 0.17]
during = np.array([reduced(V, fault=7)] * 3)
after = np.array([reduced(V, out=line)] * 3)
angles = swing(E, during, after, times)
for t, s in zip(times, spread(angles)):
    print(f"cleared after {t:.2f} s: " + (f"at most {s:.0f} degrees apart" if s < 180 else "generator 2 loses synchronism"))
```

```text
cleared after 0.10 s: at most 93 degrees apart
cleared after 0.16 s: at most 139 degrees apart
cleared after 0.17 s: generator 2 loses synchronism
```

![Angle of generator 2 against generator 1 after a fault at bus 7. Cleared after 0.16 s it swings to 139 degrees and comes back. Cleared after 0.17 s it hesitates near the same angle and then keeps growing.](transient-stability-9bus.svg "Angle of generator 2 against generator 1 of the 9-bus system, fault at bus 7, line 5-7 opened. Computed with the code of this guide.")

One hundredth of a second decides. A [master's thesis](https://ninercommons.charlotte.edu/record/3670/files/BUYYANAPRAGADA_uncc_0694N_10855.pdf) with the same system and model
(Buyyanapragada, 2015, cases 5 and 6) also finds it stable when cleared after 0.16 s and unstable after 0.17 s.

## The critical clearing time of every line

Halve the interval for all faults together: each line, with a fault close to either end, opened at both ends when the fault is cleared.

```python
def critical(V, E, faults):
    during = np.array([reduced(V, fault=bus) for _, bus in faults])
    after = np.array([reduced(V, out=out) for out, _ in faults])
    low, high = np.zeros(len(faults)), np.ones(len(faults))
    while (high - low).max() > 0.0005:
        middle = (low + high) / 2
        stable = spread(swing(E, during, after, middle)) < 180
        low, high = np.where(stable, middle, low), np.where(stable, high, middle)
    return low

faults = [(k, bus) for k in range(3, 9) for bus in branches[k][:2]]
result = critical(V, E, faults)
print("line   fault at   critical clearing time")
for (k, bus), t in sorted(zip(faults, result), key=lambda x: x[1]):
    print(f"{branches[k][0]}-{branches[k][1]} {bus:10} {1000 * t:14.0f} ms")

bus_only = critical(V, E, [(None, 7)])[0]
print(f"fault at bus 7 without a line that opens: {1000 * bus_only:.0f} ms")
```

```text
line   fault at   critical clearing time
5-7          7            161 ms
7-8          7            181 ms
6-9          9            214 ms
8-9          9            234 ms
7-8          8            259 ms
8-9          8            302 ms
4-5          4            308 ms
4-6          4            310 ms
5-7          5            317 ms
4-5          5            383 ms
6-9          6            389 ms
4-6          6            449 ms
fault at bus 7 without a line that opens: 231 ms
```

The faults next to generators 2 and 3 leave the least time. Generator 1 has the most inertia, and is loaded least for its size. The last value has a line less to lose; the thesis has it between 0.23
and 0.24 s. Protection that clears a fault in 100 ms, breaker included, is fast enough for all of these. A second stage after 400 ms is too late for
eleven of the twelve.

## More power, less time

The same plant is less stable when it produces more: the rotor starts at a larger angle, and speeds up faster. This takes the power of generator 2 up, with generator 1
taking the rest:

```python
print("generator 2   critical clearing time")
for mw in (80, 120, 163, 200, 240):
    V, power = power_flow({**setpoint, 2: (mw, 1.025)})
    E = behind_reactance(V, power)
    print(f"{mw:8} MW {1000 * critical(V, E, [(line, 7)])[0]:14.0f} ms")
```

```text
generator 2   critical clearing time
      80 MW            510 ms
     120 MW            297 ms
     163 MW            161 ms
     200 MW             51 ms
     240 MW              0 ms
```

At 240 MW even a fault that is cleared at once is too much: without line 5-7 the remaining network cannot hold the machine after the switching.
That is why operators limit the output of plants when a line is out: no line is overloaded, but a fault could not be cleared in time.

## How far to trust it

- The classical model holds for the first swing. It has no voltage regulator, no governor and no damping. Without damping a machine can also be lost in a later
  swing: look at 10 s instead of 3 s, and some of the twelve times above become shorter, by up to 42 ms.
- A spread of 180° is a rule for deciding that synchronism is lost, not a law. With 200° one of the twelve times changes, by 15 ms.
- Constant-admittance loads take less power while the voltage is low. Motors do the opposite, and make it worse.
- Wind, solar and batteries behind converters have no rotor angle. Their controls decide, which this model does not have.

For studies that count, use a program with full machine models, such as ANDES or DynaWo, which are open source.

## Next

- One machine, equal areas, and the table by hand: [the critical clearing time calculator](/engineer/transient-stability).
- The current of the same fault: [short circuits in Python](/learn/guides/short-circuit-python).
- To practise with new numbers: [problems on the critical clearing time](/learn/practice/clearing-time).

::tool[Find the critical clearing time of your own machine]{href="/engineer/transient-stability"}
