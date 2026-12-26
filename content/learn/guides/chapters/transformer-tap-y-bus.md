# Transformer tap ratio and phase shift in the Y-bus: the pi model and seven mistakes

A transformer with a tap adds four numbers to the admittance matrix, and there are many ways to get them wrong: the ratio at the wrong end, upside down,
without its square, or with the wrong sign of the phase shift. Most of these mistakes still converge. This guide makes each of them on purpose in the IEEE 300-bus
network, measures what it does to the voltages, and gives two tests on a single transformer that find them.

## From the nameplate to a ratio

```sh
pip install openflux-engine scipy pypower --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
curl -O https://openflux.eu/cases/pglib_case300_ieee.m
```

In per unit a transformer at its rated ratio disappears only if its rated voltages are the base voltages. In general the ratio is that of the windings divided by that of
the bases. Take a transformer of 115/21 kV, 40 MVA, with $r$ = 0.5 % and $x$ = 10 %, between buses of 110 and 20 kV. Its tap changer is on
the high side, at +2 steps of 1.25 %:

```python
import numpy as np

base_mva = 100
high = 115 * (1 + 2 * 0.0125)                    # kV, with the tap
t = (high / 110) / (21 / 20)
z = complex(0.005, 0.10) * (21 / 20) ** 2 * base_mva / 40
print(f"t = {t:.5f} at the 110 kV end, z = {z.real:.5f} + j{z.imag:.5f} pu at the 20 kV end")
```

```text
t = 1.02056 at the 110 kV end, z = 0.01378 + j0.27563 pu at the 20 kV end
```

The impedance in per cent belongs to the rating of the transformer, so it is converted to the base of the network, with the winding *without* the tap. It
then stays the same when the tap moves. pandapower gives the same voltages for this transformer.

## Four numbers

With the ratio $t = \tau e^{j\theta}$ at the *from* end and the pi model of admittance $y = 1/z$ and charging $b$ behind it, the lesson
[Lines, transformers and the admittance matrix](/learn/power-flow-fundamentals/network-model) derives

$$
Y_{ff} = \frac{y + jb/2}{|t|^2}, \quad Y_{ft} = -\frac{y}{t^*}, \quad Y_{tf} = -\frac{y}{t}, \quad Y_{tt} = y + j\frac{b}{2}.
$$

```python
def stamp(y, b, t):
    """Yff, Yft, Ytf and Ytt of a branch with the ratio t : 1 at its from end."""
    return (y + 0.5j * b) / abs(t) ** 2, -y / np.conj(t), -y / t, y + 0.5j * b
```

Many textbooks draw a tap without an ideal transformer, as a pi model with other values. For a real $t$ it is the same matrix: $y/t$ between the buses, $y(1-t)/t^2$
from the first bus to earth, and $y(t-1)/t$ from the second.

```python
y, t = 1 / 0.25202j, 0.932                       # the transformer 5-6 of the IEEE 14-bus network
series, first, second = y / t, y * (1 - t) / t**2, y * (t - 1) / t
pi = [series + first, -series, -series, series + second]
print("same matrix:", np.allclose(pi, stamp(y, 0, t)))
print(f"to earth: {first.imag:+.3f}j pu at bus 5 (a reactor), {second.imag:+.3f}j pu at bus 6 (a capacitor)")
```

```text
same matrix: True
to earth: -0.311j pu at bus 5 (a reactor), +0.290j pu at bus 6 (a capacitor)
```

That is how a ratio below 1 at the from end raises the voltage at the other end. With a phase shift there is no such circuit: $Y_{ft}$ and $Y_{tf}$ differ, and in
any circuit of impedances they are equal.

## The network, and Newton-Raphson

The 300-bus network has 62 transformers with a ratio other than 1, and a real phase shifter of -11.4° between buses 196 and 2040. The set points in the file do not cover the load,
so `openflux.balance` [shares the difference](/learn/guides/distributed-slack-python) first.

```python
import openflux

net = openflux.balance(openflux.load("pglib_case300_ieee.m"))
case = net.to_dict()
number = {bus["id"]: i for i, bus in enumerate(case["buses"])}
branches = [b for b in case["branches"] if b.get("in_service", True)]
n = len(number)

def y_bus(stamp):
    Y = np.zeros((n, n), dtype=complex)
    for br in branches:
        f, to = number[br["from"]], number[br["to"]]
        t = br.get("tap_ratio", 1) * np.exp(1j * np.radians(br.get("phase_shift_deg", 0)))
        ff, ft, tf, tt = stamp(1 / complex(br["r_pu"], br["x_pu"]), br.get("b_pu", 0), t)
        Y[f, f] += ff
        Y[f, to] += ft
        Y[to, f] += tf
        Y[to, to] += tt
    for shunt in case["shunts"]:
        if shunt.get("in_service", True):
            Y[number[shunt["bus"]], number[shunt["bus"]]] += complex(shunt["g_mw"], shunt["b_mvar"]) / case["base_mva"]
    return Y

S, start = np.zeros(n, dtype=complex), np.ones(n)
kind = np.array([bus["kind"] for bus in case["buses"]])
for load in case["loads"]:
    if load.get("in_service", True):
        S[number[load["bus"]]] -= complex(load["p_mw"], load["q_mvar"]) / case["base_mva"]
for gen in case["generators"]:
    if gen.get("in_service", True):
        S[number[gen["bus"]]] += gen["p_mw"] / case["base_mva"]
        if kind[number[gen["bus"]]] != "pq":
            start[number[gen["bus"]]] = gen["vm_setpoint_pu"]
```

The solver is the one that [Write a Newton-Raphson power flow in Python](/learn/guides/newton-raphson-python) explains. A ratio changes nothing in it: taps are only in $Y$.

```python
pq = np.flatnonzero(kind == "pq")
pvpq = np.r_[np.flatnonzero(kind == "pv"), pq]

def newton_raphson(Y, most=15):
    magnitude, angle = start.copy(), np.zeros(n)
    for _ in range(most):
        V = magnitude * np.exp(1j * angle)
        I = Y @ V
        error = V * np.conj(I) - S
        mismatch = np.r_[error[pvpq].real, error[pq].imag]
        if abs(mismatch).max() < 1e-8:
            return V
        unit = V / abs(V)
        by_angle = 1j * np.diag(V) @ np.conj(np.diag(I) - Y * V)
        by_magnitude = np.diag(V) @ np.conj(Y * unit) + np.diag(np.conj(I) * unit)
        J = np.block([[by_angle[np.ix_(pvpq, pvpq)].real, by_magnitude[np.ix_(pvpq, pq)].real],
                      [by_angle[np.ix_(pq, pvpq)].imag, by_magnitude[np.ix_(pq, pq)].imag]])
        step = np.linalg.solve(J, -mismatch)
        angle[pvpq] += step[:len(pvpq)]
        magnitude[pq] += step[len(pvpq):]
    return None

V = newton_raphson(y_bus(stamp))
result = openflux.solve(net)
slack = np.flatnonzero(kind == "slack")[0]
right_angle = result.buses["va_deg"] - result.buses["va_deg"][slack]
print(f"largest difference with openflux: {abs(abs(V) - result.buses['vm_pu']).max():.6f} pu, "
      f"{abs(np.degrees(np.angle(V)) - right_angle).max():.6f} degrees")
```

```text
largest difference with openflux: 0.000000 pu, 0.000000 degrees
```

## The same in PYPOWER

PYPOWER is a translation of MATPOWER, and has the same convention: the ratio at the from bus. A line has the value 0 there, which stands for 1. If you read such a file
yourself, replace it, or you divide by zero.

```python
from pypower.api import ppoption, runpf

bus = np.zeros((n, 13))
bus[:, 0] = np.arange(n)
bus[:, 1] = [{"pq": 1, "pv": 2, "slack": 3}[k] for k in kind]
bus[:, 6:13] = 1, 1, 0, 1, 1, 2, 0
for shunt in case["shunts"]:
    if shunt.get("in_service", True):
        bus[number[shunt["bus"]], 4:6] += shunt["g_mw"], shunt["b_mvar"]
bus[:, 2:4] = np.c_[-S.real, -S.imag] * case["base_mva"]
gen = np.zeros((n, 21))                          # a unit without power at every bus that holds its voltage
gen[:, 0], gen[:, 5], gen[:, 7] = np.arange(n), start, kind != "pq"
gen[:, 3], gen[:, 4], gen[:, 6] = 9999, -9999, case["base_mva"]
branch = np.zeros((len(branches), 13))
for row, br in zip(branch, branches):
    row[:5] = number[br["from"]], number[br["to"]], br["r_pu"], br["x_pu"], br.get("b_pu", 0)
    row[8:13] = br.get("tap_ratio", 1), br.get("phase_shift_deg", 0), 1, -360, 360

tables = {"version": "2", "baseMVA": case["base_mva"], "bus": bus, "gen": gen, "branch": branch}
other, success = runpf(tables, ppoption(VERBOSE=0, OUT_ALL=0))
print(f"largest difference with PYPOWER: {abs(abs(V) - other['bus'][:, 7]).max():.6f} pu, "
      f"{abs(np.degrees(np.angle(V)) - other['bus'][:, 8]).max():.6f} degrees")
```

```text
largest difference with PYPOWER: 0.000000 pu, 0.000000 degrees
```

## Seven mistakes

Each is one change to `stamp`. The last column of the output is the power that flows into the phase shifter at bus 196:

```python
mistakes = {
    "ratio at the other end": lambda y, b, t: stamp(y, b, t)[::-1],
    "ratio upside down": lambda y, b, t: stamp(y, b, 1 / t),
    "no square in Yff": lambda y, b, t: ((y + 0.5j * b) / abs(t), *stamp(y, b, t)[1:]),
    "wrong sign of the shift": lambda y, b, t: stamp(y, b, np.conj(t)),
    "no conjugate in Yft": lambda y, b, t: (stamp(y, b, t)[0], -y / t, *stamp(y, b, t)[2:]),
    "shift left out": lambda y, b, t: stamp(y, b, abs(t)),
    "all of b at each end": lambda y, b, t: stamp(y, 2 * b, t),
}
shifter = next(b for b in branches if b["phase_shift_deg"] != 0)
f, to = number[shifter["from"]], number[shifter["to"]]

def into_shifter(V, stamp):
    ff, ft, _, _ = stamp(1 / complex(shifter["r_pu"], shifter["x_pu"]), shifter["b_pu"], np.exp(1j * np.radians(shifter["phase_shift_deg"])))
    return (V[f] * np.conj(ff * V[f] + ft * V[to])).real * case["base_mva"]

print(f"{'':24}{'voltage':>10}{'angle':>8}{'buses > 0.01 pu':>17}{'shifter':>10}")
print(f"{'right':24}{'':35}{into_shifter(V, stamp):7.0f} MW")
for name, wrong in mistakes.items():
    W = newton_raphson(y_bus(wrong))
    if W is None:
        print(f"{name:24}  no solution found")
        continue
    voltage = abs(abs(W) - abs(V))
    angle = abs(np.degrees(np.angle(W / V)))
    print(f"{name:24}{voltage.max():7.3f} pu{angle.max():7.1f}°{(voltage > 0.01).sum():17}{into_shifter(W, wrong):7.0f} MW")
```

```text
                           voltage   angle  buses > 0.01 pu   shifter
right                                                           68 MW
ratio at the other end    0.158 pu   23.9°              151    -11 MW
ratio upside down         0.180 pu   24.2°              151    -13 MW
no square in Yff          no solution found
wrong sign of the shift   0.030 pu   20.0°                3    -15 MW
no conjugate in Yft       no solution found
shift left out            0.008 pu    9.8°                0     26 MW
all of b at each end      0.108 pu    4.4°              166     70 MW
```

- **The ratio at the wrong end or upside down** is off by up to 0.18 pu, and it converges without a complaint. The two look alike because they nearly are the same: moving a ratio to the other end is allowed
  if you turn it over *and* convert the impedance (below).
- **A missing square or conjugate** gives no solution here. That is luck: without the square the IEEE 57-bus network does converge, with voltages up to 0.119 pu wrong.
- **The sign of the shift** hardly shows in the voltages. It shows in the angles, and the power through the phase shifter goes the other way. Compare those too.
- **Leaving the shift out** changes no voltage by more than 0.008 pu, but the flow by 42 MW. The `case300.m` of MATPOWER [has lost this shift](/learn/guides/ieee-common-data-format), and that is easy to miss.

## Two tests that find them

You do not need a solution to compare with. Take one transformer without charging and leave one end open. No current flows through it then, so it only shows its ratio. Fed at the
from end, the other end has $V_t = V_f / t$. Fed at the to end, the from end has $V_f = t\,V_t$.

```python
def test(stamp, t=0.95 * np.exp(1j * np.radians(10))):
    ff, ft, tf, tt = stamp(1 / complex(0.01, 0.1), 0, t)
    return np.isclose(-tf / tt, 1 / t), np.isclose(-ft / ff, t)

for name, wrong in {"right": stamp, **mistakes}.items():
    forwards, backwards = test(wrong)
    print(f"{name:24} fed at from: {'ok' if forwards else 'WRONG':6} fed at to: {'ok' if backwards else 'WRONG'}")
```

```text
right                    fed at from: ok     fed at to: ok
ratio at the other end   fed at from: WRONG  fed at to: WRONG
ratio upside down        fed at from: WRONG  fed at to: WRONG
no square in Yff         fed at from: ok     fed at to: WRONG
wrong sign of the shift  fed at from: WRONG  fed at to: WRONG
no conjugate in Yft      fed at from: ok     fed at to: WRONG
shift left out           fed at from: WRONG  fed at to: WRONG
all of b at each end     fed at from: ok     fed at to: ok
```

Six of the seven fail at least one test. Use a shift that is not 0 in the test, or three of those six pass it. For the charging, take a line with $t = 1$ and add up its row of the matrix: $Y_{ff} + Y_{ft}$ has to be $jb/2$.

## When the ratio is at the other end

Programs differ. pandapower has the tap on the side that `tap_side` names, and some files give the ratio at the low side. To move a ratio from the *to* to the *from*
end, turn it over and take the impedance along:

$$
t_\text{from} = \frac{1}{t_\text{to}}, \qquad z_\text{from} = |t_\text{to}|^2 z, \qquad b_\text{from} = \frac{b}{|t_\text{to}|^2}.
$$

```python
y, b, t = 1 / complex(0.01, 0.1), 0.02, 0.95 * np.exp(1j * np.radians(10))
at_to_end = stamp(y, b, t)[::-1]
moved = stamp(y / abs(t) ** 2, b / abs(t) ** 2, 1 / t)
print("moved with its impedance:", np.allclose(at_to_end, moved))
print(f"only turned over: Yff is off by {100 * abs(stamp(y, b, 1 / t)[0] / at_to_end[0] - 1):.0f} %")
```

```text
moved with its impedance: True
only turned over: Yff is off by 10 %
```

Forgetting the impedance is a small mistake next to the others, which also makes it hard to find. What it does to a whole network when a
converter moves a tap and leaves the rest is in [Why pandapower and MATPOWER give different results](/learn/guides/pandapower-from-ppc).

## Next

- [The Y-bus as a sparse matrix](/learn/guides/y-bus-python), without a loop, and how to take a branch out.
- [A tap changer that moves](/learn/guides/tap-changer-python) with the voltage, over a year.
- The convention of OpenFlux is in its [specification](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/power-flow.md#2-branch-model).

::tool[See what each element of a Y-bus is made of]{href="/engineer/y-bus"}
