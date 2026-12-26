# Gauss-Seidel load flow in Python

Most courses teach the Gauss-Seidel load flow first: it needs no Jacobian, and a loop of a few lines
solves it. This guide writes one that handles PV buses, checks it on the IEEE 14-bus network, and then
measures what textbooks usually only state: how the number of iterations grows with the network, and what
the acceleration factor does.

The same method by hand, with three buses, is in
[A 3-bus load flow problem, solved step by step](/learn/guides/three-bus-load-flow#gauss-seidel-instead).

## The formula

At every bus the power fixes the current: $S_i^* = V_i^* \sum_k Y_{ik} V_k$. Take the term of bus $i$ itself
out of the sum and solve for its voltage:

$$
V_i = \frac{1}{Y_{ii}} \left( \frac{P_i - jQ_i}{V_i^*} - \sum_{k \neq i} Y_{ik} V_k \right).
$$

$V_i$ is on both sides, so this is repeated. One pass over all buses is a *sweep*. Every bus uses the newest
voltages of the others, also those from the same sweep; with only the old ones it would be the Jacobi method.

- **Slack bus**: skip it, its voltage is known.
- **PV bus**: $Q_i$ is not known, so calculate it from the present voltages first. Afterwards keep only the angle
  of the new voltage, and set the magnitude back to its set point.
- **Acceleration**: go further than the formula says, $V_i \leftarrow V_i + \alpha\,(V_i^\text{new} - V_i)$, with
  $\alpha$ between 1 and 2.

## The data

```sh
pip install openflux-engine scipy --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
curl -O https://openflux.eu/cases/pglib_case5_pjm.m
curl -O https://openflux.eu/cases/pglib_case14_ieee.m
curl -O https://openflux.eu/cases/pglib_case30_ieee.m
curl -O https://openflux.eu/cases/pglib_case57_ieee.m
curl -O https://openflux.eu/cases/pglib_case118_ieee.m
```

OpenFlux reads the files, gives the admittance matrix, and is the program to compare with. That matrix needs
SciPy; to build it yourself, see [the first step of the Newton-Raphson
guide](/learn/guides/newton-raphson-python).

```python
import numpy as np
import openflux
from openflux.matrices import admittance

def data(network):
    """Admittance matrix, power into every bus, voltage set points, and the kind of every bus."""
    case = network.to_dict()
    number = {bus["id"]: i for i, bus in enumerate(case["buses"])}
    kind = np.array([bus["kind"] for bus in case["buses"]])
    S, V = np.zeros(len(number), dtype=complex), np.ones(len(number))
    for load in case["loads"]:
        S[number[load["bus"]]] -= complex(load["p_mw"], load["q_mvar"]) / case["base_mva"]
    for gen in case["generators"]:
        i = number[gen["bus"]]
        S[i] += gen["p_mw"] / case["base_mva"]
        if kind[i] != "pq":
            V[i] = gen["vm_setpoint_pu"]
    return admittance(network).bus.toarray(), S, V, kind
```

## The method

```python
def gauss_seidel(network, alpha=1.0, tolerance=1e-6, sweeps=5000):
    Y, S, setpoint, kind = data(network)
    V = setpoint.astype(complex)                      # flat start: every angle is 0
    others = np.flatnonzero(kind != "slack")
    pq = kind == "pq"
    errors = []
    for sweep in range(1, sweeps + 1):
        for i in others:
            if kind[i] == "pv":
                S[i] = complex(S[i].real, (V[i] * np.conj(Y[i] @ V)).imag)
            new = (np.conj(S[i] / V[i]) - Y[i] @ V) / Y[i, i] + V[i]
            V[i] += alpha * (new - V[i])
            if kind[i] == "pv":
                V[i] *= setpoint[i] / abs(V[i])
        rest = V * np.conj(Y @ V) - S                 # what the power balance still misses
        errors.append(max(abs(rest[others].real).max(), abs(rest[pq].imag).max(initial=0)))
        if errors[-1] < tolerance:
            return V, errors
        if abs(V).max() > 5:
            break
    return None, errors
```

`Y[i] @ V` has the term of bus $i$ in it as well; the `+ V[i]` takes it out again.

```python
network = openflux.load("pglib_case14_ieee.m")
V, errors = gauss_seidel(network)
result = openflux.solve(network)
print(f"{len(errors)} sweeps")
print(f"largest difference {abs(abs(V) - result.buses['vm_pu']).max():.0e} pu, "
      f"{abs(np.degrees(np.angle(V)) - result.buses['va_deg']).max():.0e} degrees")
for sweep in (1, 10, 50, 100, 150):
    print(f"after sweep {sweep:3d}: mismatch {errors[sweep - 1]:.1e} pu")
```

```text
179 sweeps
largest difference 7e-08 pu, 4e-05 degrees
after sweep   1: mismatch 6.3e-01 pu
after sweep  10: mismatch 2.1e-01 pu
after sweep  50: mismatch 1.1e-02 pu
after sweep 100: mismatch 2.9e-04 pu
after sweep 150: mismatch 7.8e-06 pu
```

The answer is right, but it takes long. [Newton-Raphson](/learn/guides/newton-raphson-python) needs four
iterations here, because it squares its error each time. Gauss-Seidel multiplies its error by the same factor
in every sweep:

```python
factor = (errors[149] / errors[99]) ** (1 / 50)
print(f"every sweep leaves {factor:.1%} of the error, so one digit takes {-1 / np.log10(factor):.0f} sweeps")
```

```text
every sweep leaves 93.0% of the error, so one digit takes 32 sweeps
```

## Larger networks, and the acceleration factor

```python
files = ["case5_pjm", "case14_ieee", "case30_ieee", "case57_ieee", "case118_ieee"]
factors = [1.0, 1.2, 1.4, 1.6, 1.7, 1.8, 1.9]
print("alpha       " + "".join(f"{a:7.1f}" for a in factors))
for file in files:
    network = openflux.load(f"pglib_{file}.m")
    counts = []
    for alpha in factors:
        V, errors = gauss_seidel(network, alpha)
        counts.append("diverges" if V is None else len(errors))
    print(f"{file:12s}" + "".join(f"{c:>7}" if c != "diverges" else "     --" for c in counts))
```

```text
alpha           1.0    1.2    1.4    1.6    1.7    1.8    1.9
case5_pjm        39     25     17     30     42     64    125
case14_ieee     179    120     76     37     41     63    141
case30_ieee     467    314    202    115     73     69    173
case57_ieee     569    383    248    142     95    331     --
case118_ieee   2573   1764   1178    729    539    363    206
```

The table has the number of sweeps to a mismatch below $10^{-6}$ pu; `--` means that it diverges.

- **Without acceleration the number of sweeps grows with the network.** A bus only talks to its neighbours, so
  news from one end of the network needs many sweeps to reach the other. Every sweep is more work as well.
- **There is no best factor for every network.** The 1.6 that textbooks often give is the best of these for 14 buses. The
  larger networks want more, and 5 buses want less.
- **Too much is worse than too little.** With 1.9 the 118-bus network is solved fastest, and the 57-bus network
  not at all.

## The trap: when to stop

A common way is to stop when the voltages change by less than some small number per sweep. A slow method then looks as if
it is finished. Take the 118-bus network, and stop when no voltage changes by more than 0.0001 pu:

```python
network = openflux.load("pglib_case118_ieee.m")
exact = openflux.solve(network).buses["va_deg"]
Y, S, setpoint, kind = data(network)
V, before, sweep = setpoint.astype(complex), 0, 0
while abs(V - before).max() > 1e-4:
    before, sweep = V.copy(), sweep + 1
    for i in np.flatnonzero(kind != "slack"):
        if kind[i] == "pv":
            S[i] = complex(S[i].real, (V[i] * np.conj(Y[i] @ V)).imag)
        V[i] += (np.conj(S[i] / V[i]) - Y[i] @ V) / Y[i, i]
        if kind[i] == "pv":
            V[i] *= setpoint[i] / abs(V[i])
rest = (V * np.conj(Y @ V) - S)[kind != "slack"].real
print(f"stops after {sweep} sweeps")
print(f"largest error in an angle: {abs(np.degrees(np.angle(V)) - exact).max():.1f} degrees")
print(f"largest error in the power of a bus: {100 * abs(rest).max():.1f} MW")
```

```text
stops after 752 sweeps
largest error in an angle: 1.1 degrees
largest error in the power of a bus: 1.4 MW
```

The changes are small because the method is slow, not because the answer is close. Stop on the mismatch of the power
balance instead, as the function above does.

## When to use it

For learning, and to get a feeling for iterations. For everything else there is Newton-Raphson, whose number of
iterations hardly depends on the size of the network:

```python
for file in files:
    solved = openflux.solve(openflux.load(f"pglib_{file}.m"))
    print(f"{file:12s} {solved.document['convergence']['iterations']} iterations")
```

```text
case5_pjm    3 iterations
case14_ieee  4 iterations
case30_ieee  4 iterations
case57_ieee  4 iterations
case118_ieee 4 iterations
```

Between the two is the [fast decoupled load flow](/learn/guides/fast-decoupled-python): more iterations than Newton-Raphson, but
cheap ones. For a distribution feeder without loops there is a method that is simpler than both, the
[backward/forward sweep](/learn/guides/backward-forward-sweep).

Did you write your own for a course? Compare [every sweep](/engineer/newton-raphson), or your voltages with those of
[the 14-bus network](/learn/guides/ieee-14-bus), or paste your line data in the
[Y-bus calculator](/engineer/y-bus) first: most mistakes are in that matrix.

::tool[Solve your own network in the browser]{href="/engineer/grid"}
