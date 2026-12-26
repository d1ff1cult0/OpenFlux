# Generator reactive limits in power flow: PV to PQ switching in Python

A generator holds the voltage of its bus by changing its reactive power, until it can give or take no more. Then the voltage moves, and the bus
changes from PV to PQ. That takes a few lines around a Newton-Raphson power flow. The step back, from PQ to PV, is easily forgotten, and without it
the result can be far off: at 1.5 times the load of the IEEE 118-bus network the lowest voltage comes out at 0.722 instead of 0.816 pu. OpenFlux
and pandapower both print the wrong number there, OpenFlux with a warning since version 0.22.0. This guide shows why, how to see it, and how to write a loop that gets it right.

![Lowest voltage of the 118-bus network against the load, from 0.8 to 1.7 times. With the limits ignored it stays above 0.92 pu. With the limits and the step back it falls to 0.72 pu at 1.62 times the load. Without the step back it falls faster from 1.4 times on, and the last solution is at 1.51.](reactive-limits-118.svg "Lowest voltage of the IEEE 118-bus network as load and generation grow, with the reactive limits ignored, enforced, and enforced without ever releasing a generator. A dot is the last solution, in steps of 0.01. Computed with the code of this guide.")

## By hand: one plant, one line

```sh
pip install openflux-engine scipy pandapower==3.5.6 pypower --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
curl -O https://openflux.eu/cases/pglib_case14_ieee.m
curl -O https://openflux.eu/cases/pglib_case39_epri.m
curl -O https://openflux.eu/cases/pglib_case57_ieee.m
curl -O https://openflux.eu/cases/pglib_case118_ieee.m
```

A strong grid at 1 pu feeds bus 2 over a line of $x$ = 0.1 pu on a base of 100 MVA. At bus 2 are a load of 150 MW and 80 Mvar, and a plant that makes 50 MW and has to hold
1 pu. The line brings the other 100 MW, so $\sin\delta = 0.1 \cdot 1 / (1 \cdot 1)$. The line itself takes reactive power at bus 2,

$$
\frac{V_2^2 - V_1 V_2 \cos\delta}{x} = \frac{1 - 0.99499}{0.1} = 0.0501,
$$

and the plant has to deliver 80 + 5.0 = 85.0 Mvar. Suppose that it can deliver 50 at most. The equation for $Q$ now holds with 50 Mvar, and $V_2$ is the unknown. The bus
draws $P$ = 1 and $Q$ = 0.3 from the line, and with $\sin^2\delta + \cos^2\delta = 1$ the angle disappears:

$$
(V_2^2 + xQ)^2 + (xP)^2 = V_1^2 V_2^2 .
$$

That is a quadratic equation in $V_2^2$, and its largest root is the voltage:

```python
import numpy as np

x, p, q = 0.1, 1.0, 0.3
v2 = np.sqrt(max(np.roots([1, 2 * x * q - 1, x**2 * (p**2 + q**2)])))
print(f"voltage at the limit: {v2:.4f} pu")
```

```text
voltage at the limit: 0.9635 pu
```

So the set point of 1 pu is not a property of the bus. It is a wish, with a price in Mvar.

## The loop

First the data: the power that is given at every bus, the set point of the voltage, and the limits, added up over the generators at a bus (all generators here have limits). OpenFlux reads the
network and makes the [admittance matrix](/learn/guides/y-bus-python).

```python
import openflux
from openflux.matrices import admittance

def read(network):
    case = network.to_dict()
    number = {bus["id"]: i for i, bus in enumerate(case["buses"])}
    kind = np.array([bus["kind"] for bus in case["buses"]])
    S, target = np.zeros(len(kind), complex), np.ones(len(kind))
    low, high = np.zeros(len(kind)), np.zeros(len(kind))
    for load in case["loads"]:
        S[number[load["bus"]]] -= complex(load["p_mw"], load["q_mvar"])
    for generator in case["generators"]:
        if generator["in_service"]:
            i = number[generator["bus"]]
            S[i] += generator["p_mw"]
            if kind[i] == "pq":                  # a generator with a fixed reactive power
                S[i] += 1j * generator["q_mvar"]
            else:
                target[i] = generator["vm_setpoint_pu"]
                low[i] += generator["q_min_mvar"]
                high[i] += generator["q_max_mvar"]
    base = case["base_mva"]
    return admittance(network)[0].toarray(), S / base, target, low / base, high / base, kind, list(number)
```

The iteration is that of [Write a Newton-Raphson power flow in Python](/learn/guides/newton-raphson-python):

```python
def newton(Y, S, V, pv, pq):
    magnitude, angle, pvpq = abs(V), np.angle(V), np.r_[pv, pq].astype(int)
    for _ in range(30):
        V = magnitude * np.exp(1j * angle)
        I = Y @ V
        error = V * np.conj(I) - S
        mismatch = np.r_[error[pvpq].real, error[pq].imag]
        if abs(mismatch).max() < 1e-10:
            return V
        unit = V / abs(V)
        da = 1j * np.diag(V) @ np.conj(np.diag(I) - Y * V)
        dm = np.diag(V) @ np.conj(Y * unit) + np.diag(np.conj(I) * unit)
        J = np.block([[da[np.ix_(pvpq, pvpq)].real, dm[np.ix_(pvpq, pq)].real],
                      [da[np.ix_(pq, pvpq)].imag, dm[np.ix_(pq, pq)].imag]])
        step = np.linalg.solve(J, -mismatch)
        angle[pvpq] += step[:len(pvpq)]
        magnitude[pq] += step[len(pvpq):]
        if not np.isfinite(magnitude).all() or abs(magnitude).max() > 1e3:
            break
    raise RuntimeError("no solution")
```

New is the loop around it. After every solution it computes what each generator bus delivers, and collects the changes that are needed:

```python
def solve(network, back=True, one_at_a_time=False, report=False):
    """The complex voltages, and the buses held at a limit. The slack bus is not limited here."""
    Y, S, target, low, high, kind, name = read(network)
    generators, held, seen = np.flatnonzero(kind == "pv"), {}, []
    V = target.astype(complex)
    while True:
        limited = S.copy()
        for i, limit in held.items():
            limited[i] += 1j * (high[i] if limit == "upper" else low[i])
        pv = np.array([i for i in generators if i not in held], int)
        pq = np.array([i for i in range(len(S)) if kind[i] == "pq" or i in held], int)
        V[pv] *= target[pv] / abs(V[pv])                 # start from the last solution
        V = newton(Y, limited, V, pv, pq)
        Q = (V * np.conj(Y @ V) - S).imag                # what the generators deliver

        change = {}                                      # bus: (how far off, new state)
        for i in generators:
            if held.get(i) == "upper":
                if back and abs(V[i]) > target[i] + 1e-7:
                    change[i] = abs(V[i]) - target[i], "back to PV"
            elif held.get(i) == "lower":
                if back and abs(V[i]) < target[i] - 1e-7:
                    change[i] = target[i] - abs(V[i]), "back to PV"
            elif Q[i] > high[i] + 1e-7:
                change[i] = Q[i] - high[i], "upper"
            elif Q[i] < low[i] - 1e-7:
                change[i] = low[i] - Q[i], "lower"
        if one_at_a_time and change:
            worst = max(change, key=change.get)
            change = {worst: change[worst]}
        if report:
            print("voltages", abs(V).round(4), "|", ", ".join(f"bus {name[i]}: {new}" for i, (_, new) in change.items()) or "done")
        if not change:
            return V, {name[i]: limit for i, limit in held.items()}
        for i, (_, new) in change.items():
            held[i] = new
            if new == "back to PV":
                del held[i]
        if held in seen:
            raise RuntimeError("cycle")
        seen.append(dict(held))
```

On the network from above:

```python
def small(buses, branches, generators, loads):
    return openflux.Network.from_dict({
        "format": "openflux.network", "version": 0, "name": "small", "base_mva": 100.0,
        "buses": [{"id": i, "kind": kind, "base_kv": 110.0} for i, kind in buses],
        "branches": [{"from": f, "to": t, "r_pu": 0.0, "x_pu": x} for f, t, x in branches],
        "generators": [{"bus": bus, "p_mw": p, "vm_setpoint_pu": v, "q_min_mvar": low, "q_max_mvar": high}
                       for bus, p, v, low, high in generators],
        "loads": [{"bus": bus, "p_mw": p, "q_mvar": q} for bus, p, q in loads], "shunts": []})

grid = (1, 0, 1.0, -999, 999)
one_plant = small([(1, "slack"), (2, "pv")], [(1, 2, 0.1)], [grid, (2, 50, 1.0, -20, 50)], [(2, 150, 80)])
V, held = solve(one_plant, report=True)
print(held)
```

```text
voltages [1. 1.] | bus 2: upper
voltages [1.     0.9635] | done
{2: 'upper'}
```

The same 0.9635 pu as by hand.

## The step back

A generator at a limit can no longer hold its voltage, and the limit decides on which side of the set point the voltage ends up:

| Bus | Reactive power | Voltage |
|---|---|---|
| Not at a limit | between the limits | at its set point |
| At the upper limit | the maximum | at or **below** the set point: more is wanted, but there is no more |
| At the lower limit | the minimum | at or **above** the set point: it would absorb more, but cannot |

A solution counts only if every generator bus is in one of these rows. A bus at its upper limit with a voltage *above* the set point is in none. Its regulator
would lower the excitation until the set point is reached, and leave the limit. So that bus must be released: it becomes PV again.

This happens when several generators change at the same time. Put a second plant in the example: bus 3 has the load and a plant that wants 1.03 pu, and the
plant at bus 2 wants 1 pu.

```python
two_plants = small([(1, "slack"), (2, "pv"), (3, "pv")], [(1, 2, 0.1), (2, 3, 0.05)],
                   [grid, (2, 50, 1.00, -10, 80), (3, 50, 1.03, -20, 60)], [(3, 200, 80)])
free = openflux.solve(two_plants)
print("without limits, Mvar:", free.generators["q_mvar"].round(1))
for back in (False, True):
    print("\nwith the step back" if back else "\nwithout the step back")
    V, held = solve(two_plants, back=back, report=True)
    print("held:", held)
```

```text
without limits, Mvar: [  5.  -49.5 147.3]

without the step back
voltages [1.   1.   1.03] | bus 2: lower, bus 3: upper
voltages [1.     0.949  0.9349] | done
held: {2: 'lower', 3: 'upper'}

with the step back
voltages [1.   1.   1.03] | bus 2: lower, bus 3: upper
voltages [1.     0.949  0.9349] | bus 2: back to PV
voltages [1.    1.    0.987] | done
held: {3: 'upper'}
```

Without limits, bus 3 pushes 147 Mvar into the network to keep its 1.03 pu, and bus 2 has to absorb almost 50 to stay at 1 pu. Both are over a limit, so both are held. But with bus 3
at 60 Mvar there is nothing left to absorb. The plant at bus 2 stays at -10 Mvar and *lowers* a voltage that is already 0.05 pu too low, while it could deliver 80. Released, it brings its bus
back to 1 pu.

A simple test finds this in the result of any program. It needs only the voltages:

```python
def wrong_side(network, V):
    """Generator buses with a voltage off the set point, though they have room to correct it."""
    Y, S, target, low, high, kind, name = read(network)
    Q = (V * np.conj(Y @ V) - S).imag
    too_low = (abs(V) < target - 1e-5) & (Q < high - 1e-5)
    too_high = (abs(V) > target + 1e-5) & (Q > low + 1e-5)
    return {name[i]: round(float(abs(V[i]) - target[i]), 4) for i in np.flatnonzero((kind == "pv") & (too_low | too_high))}

import pandapower as pp
from openflux.pandapower import to_pandapower

def with_openflux(network):
    result = openflux.solve(network, enforce_q_limits=True)
    if not result.converged:
        raise RuntimeError("no solution")
    return result.buses["vm_pu"] * np.exp(1j * np.radians(result.buses["va_deg"]))

def with_pandapower(network):
    net = to_pandapower(network)
    try:
        pp.runpp(net, enforce_q_lims=True, numba=False)
    except pp.LoadflowNotConverged:
        raise RuntimeError("no solution")
    return net.res_bus["vm_pu"].values * np.exp(1j * np.radians(net.res_bus["va_degree"].values))

ways = {"loop, no step back": lambda network: solve(network, back=False)[0],
        "loop": lambda network: solve(network)[0], "openflux": with_openflux, "pandapower": with_pandapower}
for way, function in ways.items():
    V = function(two_plants)
    print(f"{way:18} {abs(V).round(4)}  wrong side: {wrong_side(two_plants, V)}")
```

```text
loop, no step back [1.     0.949  0.9349]  wrong side: {2: -0.051}
loop               [1.    1.    0.987]  wrong side: {}
openflux           [1.     0.949  0.9349]  wrong side: {2: -0.051}
pandapower         [1.     0.949  0.9349]  wrong side: {2: -0.051}
```

Both programs give the solution without the step back. That is no accident. They follow the loop of MATPOWER (`runpf.m` with `pf.enforce_q_lims`), which holds the generators that
are over a limit (all of them, or with the value 2 the worst one), solves again, and stops when no other is over a limit. It never lets go. OpenFlux tries a second loop, with the step back, only if the first one ends without a
solution. pandapower has no second loop.

Since version 0.22.0 OpenFlux says when its result has a generator on the wrong side. The numbers are the same, and the notice names the buses:

```python
result = openflux.solve(two_plants, enforce_q_limits=True)
print([notice["message"] for notice in result.document["notices"] if notice["code"] == "held_on_wrong_side"][0])
```

```text
generators are held at a reactive limit although they have room to bring the voltage back to its set point: bus 2 (0.0510 pu below). The method, that of MATPOWER, never releases a generator; with these released the solution can differ
```

## The order matters

All at once, or the worst one first? In the 118-bus network, with a dispatch that covers the load (see
[Slack bus and distributed slack](/learn/guides/distributed-slack-python)):

```python
def grown(name, factor):
    """The network with all loads and set points of the plants multiplied."""
    case = openflux.balance(openflux.load(name)).to_dict()
    for load in case["loads"]:
        load["p_mw"] *= factor
        load["q_mvar"] *= factor
    for generator in case["generators"]:
        generator["p_mw"] *= factor
    return openflux.Network.from_dict(case)

def compare(network):
    for back in (False, True):
        for one in (False, True):
            label = f"{'step back' if back else 'no step back':12} {'one at a time' if one else 'all at once':13}"
            try:
                V, held = solve(network, back, one)
                print(f"{label}  {len(held)} held, lowest voltage {abs(V).min():.3f} pu, wrong side: {wrong_side(network, V)}")
            except RuntimeError as error:
                print(f"{label}  {error}")

ieee118 = grown("pglib_case118_ieee.m", 1.0)
compare(ieee118)
```

```text
no step back all at once    27 held, lowest voltage 0.936 pu, wrong side: {36: 0.005, 62: 0.0025, 65: 0.0058}
no step back one at a time  24 held, lowest voltage 0.936 pu, wrong side: {}
step back    all at once    24 held, lowest voltage 0.936 pu, wrong side: {}
step back    one at a time  24 held, lowest voltage 0.936 pu, wrong side: {}
```

Without the step back the two orders give different answers, both within all limits. All at once also holds the plants at buses 36, 62 and 65, which are over their limit only
as long as their neighbours are not yet held. One at a time does better here, but takes a power flow for every generator. It is not a cure either. With 1.5 times the load and generation:

```python
compare(grown("pglib_case118_ieee.m", 1.5))
```

```text
no step back all at once    32 held, lowest voltage 0.722 pu, wrong side: {66: -0.0804}
no step back one at a time  32 held, lowest voltage 0.722 pu, wrong side: {66: -0.0804}
step back    all at once    31 held, lowest voltage 0.816 pu, wrong side: {}
step back    one at a time  31 held, lowest voltage 0.816 pu, wrong side: {}
```

The difference is no longer small. The plant at bus 66 is held at its lower limit, 0.08 pu below its set point, and pulls the voltages around it down. With the step back the order
makes no difference in either example.

### No solution, and a cycle

The step back has a risk of its own: a bus can go back and forth for ever. An example is the 39-bus network at 1.65 times its load:

```python
heavy = grown("pglib_case39_epri.m", 1.65)
compare(heavy)
```

```text
no step back all at once    9 held, lowest voltage 1.000 pu, wrong side: {30: 0.5075, 32: 0.2623, 33: 0.4139, 34: 0.4031, 35: 0.4857, 36: 0.5332, 37: 0.5298, 38: 0.6356, 39: 0.4425}
no step back one at a time  no solution
step back    all at once    cycle
step back    one at a time  no solution
```

All nine plants beside the slack bus are held at their upper limit, then all nine are released, and so on. Without the step back there is an answer, with voltages that no engineer would believe:

```python
V, held = solve(heavy, back=False)
Y, S, target, low, high, kind, name = read(heavy)
print(f"highest voltage {abs(V).max():.2f} pu, slack bus {100 * (V * np.conj(Y @ V) - S).imag[kind == 'slack'][0]:.0f} Mvar")
limited = S + 1j * np.where(kind == "pv", high, 0)
rows = np.flatnonzero(kind != "slack")
for i in np.flatnonzero(kind == "pv")[:3]:
    more = limited.copy()
    more[i] += 0.01j
    print(f"bus {name[i]}: 1 Mvar more changes its voltage by {abs(newton(Y, more, V, [], rows))[i] - abs(V[i]):+.4f} pu")
print(f"pandapower: highest voltage {abs(with_pandapower(heavy)).max():.2f} pu")
print("openflux:", openflux.solve(heavy, enforce_q_limits=True).status)
```

```text
highest voltage 1.65 pu, slack bus -646 Mvar
bus 30: 1 Mvar more changes its voltage by -0.0023 pu
bus 32: 1 Mvar more changes its voltage by -0.0013 pu
bus 33: 1 Mvar more changes its voltage by -0.0022 pu
pandapower: highest voltage 1.65 pu
openflux: reactive_limits_infeasible
```

More reactive power *lowers* the voltage here. This is the lower half of the [QV curve](/learn/guides/qv-curve-python), a solution of the equations at which no real network stays. The rule for the step
back rests on the opposite, so it cannot settle. pandapower returns this solution as converged. OpenFlux reports that all generators, the slack bus included, are over their limits.

In a program:

- **Change all at once**, because it takes few rounds, and remember the combinations that you had. One at a time, the 118 buses above take a round for each of 24
  generators.
- **If one comes back, change one at a time**, the largest violation first.
- **If that fails as well, stop** and say so. It is not a proof that there is no solution, but a reason to look at the load first.
- **Compare with a margin**, here $10^{-7}$ pu. Without one, a generator exactly at its limit can switch for ever because of rounding.

## The slack bus, and other programs

The loop above never looks at the slack bus. Someone has to decide what happens there, and programs decide differently. The networks as they are in their files:

```python
for name in ("pglib_case14_ieee.m", "pglib_case57_ieee.m", "pglib_case118_ieee.m"):
    network = openflux.load(name)
    Y, S, target, low, high, kind, number = read(network)
    slack = np.flatnonzero(kind == "slack")[0]
    print(f"{name}: slack bus {number[slack]}, {100 * low[slack]:.0f} to {100 * high[slack]:.0f} Mvar, set point {target[slack]:.3f} pu")
    for way in ("openflux", "pandapower"):
        V = ways[way](network)
        Q = (V * np.conj(Y @ V) - S).imag
        print(f"  {way:10} slack bus {100 * Q[slack]:6.1f} Mvar at {abs(V[slack]):.4f} pu, lowest voltage {abs(V).min():.4f} pu, "
              f"wrong side: {wrong_side(network, V)}")
```

```text
pglib_case14_ieee.m: slack bus 1, 0 to 10 Mvar, set point 1.000 pu
  openflux   slack bus    0.0 Mvar at 1.0021 pu, lowest voltage 0.9493 pu, wrong side: {}
  pandapower slack bus   -1.0 Mvar at 1.0000 pu, lowest voltage 0.9480 pu, wrong side: {}
pglib_case57_ieee.m: slack bus 1, -123 to 123 Mvar, set point 1.000 pu
  openflux   slack bus   24.8 Mvar at 1.0000 pu, lowest voltage 0.9191 pu, wrong side: {}
  pandapower slack bus   24.8 Mvar at 1.0000 pu, lowest voltage 0.9191 pu, wrong side: {}
pglib_case118_ieee.m: slack bus 69, -300 to 300 Mvar, set point 1.000 pu
  openflux   slack bus  -64.6 Mvar at 1.0000 pu, lowest voltage 0.9174 pu, wrong side: {34: -0.0098}
  pandapower slack bus  -64.6 Mvar at 1.0000 pu, lowest voltage 0.9174 pu, wrong side: {34: -0.0098}
```

With 57 and 118 buses the slack bus is within its limits, and the two programs agree, also on the wrong side of bus 34. With 14 buses they do not:

- **pandapower** 3.5.6 leaves the generators at the slack bus out of the check (`_run_ac_pf_with_qlims_enforced` in `pf/run_newton_raphson_pf.py` removes `ref_gens`). The external grid absorbs reactive
  power, though the file says that it cannot.
- **OpenFlux**, like MATPOWER, makes the slack bus a PQ bus too, and takes another generator bus as the slack. That one now covers the losses. The result has a notice for it. `result.document["notices"]`
  lists every generator that is held:

```python
result = openflux.solve(openflux.load("pglib_case14_ieee.m"), enforce_q_limits=True)
for notice in result.document["notices"]:
    print(notice["message"])
```

```text
slack bus 1 reached a reactive limit and was switched to PQ; bus 6 is the slack instead and absorbs the change in losses (angles still refer to bus 1)
generator 1 at bus 1 held at its lower reactive limit Q = 0 pu; its bus is now PQ
generator 2 at bus 2 held at its upper reactive limit Q = 0.3 pu; its bus is now PQ
generator 3 at bus 3 held at its upper reactive limit Q = 0.4 pu; its bus is now PQ
```

If no solution is found that way, OpenFlux tries the loop with the step back, in which the slack bus keeps its role. Since version 0.22.0 it can then also hold the slack bus at its reactive limit. That bus keeps
its angle and still covers the active power, and gives up only its voltage. The notice is `slack_at_reactive_limit`.

**PYPOWER** 5.1.21 has the option `ENFORCE_Q_LIMS` as well. With the networks that come with it:

```python
from pypower import api

for case in (api.case9, api.case14, api.case30, api.case57, api.case118):
    try:
        done, success = api.runpf(case(), api.ppoption(VERBOSE=0, OUT_ALL=0, ENFORCE_Q_LIMS=1))
        print(f"{case.__name__:8} {'converged' if success else 'no solution'}")
    except IndexError as error:
        print(f"{case.__name__:8} IndexError: {error}")
```

```text
case9    converged
case14   IndexError: arrays used as indices must be of integer (or boolean) type
case30   converged
case57   converged
case118  IndexError: arrays used as indices must be of integer (or boolean) type
```

In the cases that converge no generator is over a limit. In the others one is, and PYPOWER stops in the lines of `runpf.py` that count the generators that are left. They use bus numbers, which are floating-point numbers
in its tables, as indices. So there is no PYPOWER result with active limits to compare with.

All of them, MATPOWER included, ignore the limits unless you ask for them.

| | Slack bus | Step back |
|---|---|---|
| MATPOWER 8.1, `pf.enforce_q_lims` | becomes PQ, another bus is the slack | no |
| pandapower 3.5.6, `enforce_q_lims=True` | not limited | no |
| OpenFlux, `enforce_q_limits=True` | as MATPOWER; if that fails, keeps its role | only if the first loop fails |

The row of MATPOWER is from its source; we did not run it. If two programs differ, look first at whether the limits are on in both, then at the slack bus, and then run `wrong_side` on both results.

## What it means for a study

**Growing load.** The figure at the top has the lowest voltage of the 118-bus network:

```python
def lowest(function, network):
    try:
        return f"{abs(function(network)).min():.3f}"
    except RuntimeError:
        return "none"

print("load   no limits    loop  no step back  openflux  pandapower")
for factor in (1.0, 1.2, 1.4, 1.5, 1.55, 1.6, 1.65):
    network = grown("pglib_case118_ieee.m", factor)
    values = [lowest(ways[way], network) for way in ("loop", "loop, no step back", "openflux", "pandapower")]
    print(f"{factor:4.2f} {openflux.solve(network).buses['vm_pu'].min():11.3f} {values[0]:>7} {values[1]:>13} {values[2]:>9} {values[3]:>11}")
```

```text
load   no limits    loop  no step back  openflux  pandapower
1.00       0.964   0.936         0.936     0.936       0.936
1.20       0.956   0.907         0.907     0.907       0.907
1.40       0.946   0.861         0.854     0.854       0.854
1.50       0.938   0.816         0.722     0.722       0.722
1.55       0.934   0.788          none     0.788        none
1.60       0.930   0.755          none     0.755        none
1.65       0.925    none          none      none        none
```

Without limits nothing seems wrong: 0.925 pu at 1.65 times the load. With limits the voltage is far lower, and at 1.65 no solution is found. Look at the column of OpenFlux: from 1.5 to 1.55
times the load the lowest voltage *rises*, from 0.722 to 0.788 pu. Up to 1.5 its first loop finds a solution, with bus 66 on the wrong side. At 1.55 that loop fails, and the second one, with the step back, takes
over. A jump like that in a load sweep is a sign to run `wrong_side`.

**Outages.** In the 57-bus network, each branch out of service in turn:

```python
network = openflux.load("pglib_case57_ieee.m")
for limits in (False, True):
    summary = openflux.screen(network, enforce_q_limits=limits).summary
    print(f"limits {'enforced' if limits else 'ignored '}: {summary['secure']} of {summary['outages']} outages secure, "
          f"{summary['with_new_violations']} with new violations, {summary['without_solution']} without a solution")
```

```text
limits ignored : 39 of 80 outages secure, 39 with new violations, 1 without a solution
limits enforced: 19 of 80 outages secure, 57 with new violations, 3 without a solution
```

An outage often raises the need for reactive power, and with the limits ignored the generators supply it from nowhere. The [lesson on
security](/learn/power-flow-fundamentals/security#when-generators-reach-their-reactive-limits) has the same comparison for 14 buses, and [N-1 in Python](/learn/guides/n-1-python) the rest of such a study.

So, in a study:

1. Solve without limits once, and compare the reactive power of every generator with its limits. If all are within, there is nothing to switch.
2. Otherwise enforce the limits, and run `wrong_side` on the result.
3. Say in the report whether the limits were enforced, and what was allowed at the slack bus.

Real limits are not two fixed numbers: they shrink as a plant makes more active power, and a protection may allow more for a short time. For the margin that is left at one bus, see the
[QV curve](/learn/guides/qv-curve-python), and for the largest load the [PV curve](/learn/guides/pv-curve).

::tool[Enforce the limits in the 14-bus network and watch the slack bus move]{href="/engineer/grid?case=pglib_case14_ieee&qlimits=1"}
