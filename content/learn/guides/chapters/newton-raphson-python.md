# Write a Newton-Raphson power flow in Python

A complete AC power flow fits in less than 60 lines of NumPy. This guide builds one step by
step, solves the IEEE 14-bus and 118-bus networks with it, and compares the result with an
existing program. The derivation of the equations is in the lesson
[The power-flow problem](/learn/power-flow-fundamentals/power-flow); here is the code. The same exists
[in MATLAB](/learn/guides/newton-raphson-matlab).

## The data

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.21.0
curl -O https://openflux.eu/cases/pglib_case14_ieee.m
curl -O https://openflux.eu/cases/pglib_case118_ieee.m
```

OpenFlux reads the file and is the program to compare with. The solver itself uses only NumPy.

```python
import numpy as np
import openflux

network = openflux.load("pglib_case14_ieee.m")
case = network.to_dict()
```

`case` is a dictionary with lists of buses, branches, generators, loads and shunts. Powers are
in MW and Mvar, impedances in per unit. An element can be out of service:

```python
def in_service(elements):
    return [e for e in elements if e.get("in_service", True)]
```

## 1. The admittance matrix

Every branch is a pi model with series admittance $y = 1/(r + jx)$, half of the charging $b$ at
each end, and a complex tap ratio $t$ at the *from* end. It adds four entries to $Y$. The guide on
[the Y-bus in Python](/learn/guides/y-bus-python) has more about this matrix, and
[the one on taps](/learn/guides/transformer-tap-y-bus) about the ratio and its sign.

```python
def admittance_matrix(case):
    number = {bus["id"]: i for i, bus in enumerate(case["buses"])}
    Y = np.zeros((len(number), len(number)), dtype=complex)
    for br in in_service(case["branches"]):
        f, t = number[br["from"]], number[br["to"]]
        y = 1 / complex(br["r_pu"], br["x_pu"])
        charging = 0.5j * br.get("b_pu", 0)
        tap = br.get("tap_ratio", 1) * np.exp(1j * np.radians(br.get("phase_shift_deg", 0)))
        Y[f, f] += (y + charging) / abs(tap) ** 2
        Y[t, t] += y + charging
        Y[f, t] -= y / np.conj(tap)
        Y[t, f] -= y / tap
    for shunt in in_service(case["shunts"]):
        i = number[shunt["bus"]]
        Y[i, i] += complex(shunt["g_mw"], shunt["b_mvar"]) / case["base_mva"]
    return Y
```

## 2. What is known at each bus

The power put into the network at a bus is generation minus load. At a PQ bus both $P$ and $Q$
are known, at a PV bus $P$ and the voltage magnitude, at the slack bus the voltage magnitude and
angle.

```python
def specification(case):
    number = {bus["id"]: i for i, bus in enumerate(case["buses"])}
    S = np.zeros(len(number), dtype=complex)
    V = np.ones(len(number))
    for load in in_service(case["loads"]):
        S[number[load["bus"]]] -= complex(load["p_mw"], load["q_mvar"]) / case["base_mva"]
    for gen in in_service(case["generators"]):
        i = number[gen["bus"]]
        S[i] += gen["p_mw"] / case["base_mva"]
        if case["buses"][i]["kind"] != "pq":
            V[i] = gen["vm_setpoint_pu"]
    kind = np.array([bus["kind"] for bus in case["buses"]])
    return S, V, np.flatnonzero(kind == "pv"), np.flatnonzero(kind == "pq")
```

## 3. The iteration

With $V$ the vector of complex voltages, the power that flows into the network is
$S(V) = V \circ (Y V)^*$. The unknowns are the angles at PV and PQ buses and the magnitudes at
PQ buses. Each iteration computes the mismatch, the Jacobian, and a correction:

```python
def newton_raphson(case, tolerance=1e-8, max_iterations=20):
    Y = admittance_matrix(case)
    S, magnitude, pv, pq = specification(case)
    pvpq = np.concatenate([pv, pq])
    angle = np.zeros(len(S))
    for iteration in range(max_iterations + 1):
        V = magnitude * np.exp(1j * angle)
        I = Y @ V
        error = V * np.conj(I) - S
        mismatch = np.concatenate([error[pvpq].real, error[pq].imag])
        print(f"iteration {iteration}: largest mismatch {abs(mismatch).max():.1e} pu")
        if abs(mismatch).max() < tolerance:
            return V
        unit = V / abs(V)
        dS_dangle = 1j * np.diag(V) @ np.conj(np.diag(I) - Y * V)
        dS_dmagnitude = np.diag(V) @ np.conj(Y * unit) + np.diag(np.conj(I) * unit)
        J = np.block([
            [dS_dangle[np.ix_(pvpq, pvpq)].real, dS_dmagnitude[np.ix_(pvpq, pq)].real],
            [dS_dangle[np.ix_(pq, pvpq)].imag, dS_dmagnitude[np.ix_(pq, pq)].imag],
        ])
        step = np.linalg.solve(J, -mismatch)
        angle[pvpq] += step[:len(pvpq)]
        magnitude[pq] += step[len(pvpq):]
    raise RuntimeError("no convergence")
```

`Y * V` multiplies column $k$ of $Y$ by $V_k$, so it is the matrix $Y\,\mathrm{diag}(V)$ without
building the diagonal.

```python
V = newton_raphson(case)
```

```text
iteration 0: largest mismatch 9.4e-01 pu
iteration 1: largest mismatch 1.1e-01 pu
iteration 2: largest mismatch 1.2e-03 pu
iteration 3: largest mismatch 1.3e-07 pu
iteration 4: largest mismatch 2.4e-15 pu
```

The exponent roughly doubles per iteration. That is quadratic convergence, and the best quick test of a
Jacobian: with a mistake in it, the iteration may still converge, but each step gains the same few
digits. The older [Gauss-Seidel method](/learn/guides/gauss-seidel-python) needs 179 iterations for the same network, and the
[fast decoupled method](/learn/guides/fast-decoupled-python) 11, without a new Jacobian in each.

## 4. Check it

```python
result = openflux.solve(network)
print(f"largest difference {abs(abs(V) - result.buses['vm_pu']).max():.0e} pu, "
      f"{abs(np.degrees(np.angle(V)) - result.buses['va_deg']).max():.0e} degrees")
```

```text
largest difference 6e-16 pu, 1e-14 degrees
```

The same code on a larger network:

```python
network = openflux.load("pglib_case118_ieee.m")
V = newton_raphson(network.to_dict())
result = openflux.solve(network)
print(f"largest difference {abs(abs(V) - result.buses['vm_pu']).max():.0e} pu")
```

```text
iteration 0: largest mismatch 3.5e+00 pu
iteration 1: largest mismatch 9.1e-01 pu
iteration 2: largest mismatch 2.9e-02 pu
iteration 3: largest mismatch 3.8e-05 pu
iteration 4: largest mismatch 6.1e-11 pu
largest difference 1e-15 pu
```

## What a real program adds

- **Sparse matrices.** Most entries of $Y$ and $J$ are zero. `np.linalg.solve` on a network of
  10,000 buses would need a dense matrix of about 20,000 by 20,000, or 3 GB.
- **A better start.** Large networks may diverge from a flat start; the solution of a DC power flow or
  the voltages in the file help.
- **Reactive limits.** A generator at its limit no longer holds its voltage, and its bus becomes
  a PQ bus. The [loop around the solver](/learn/guides/reactive-limits-python) also has to know when to switch back.
- **Loads that depend on the voltage.** They take [two more lines](/learn/guides/zip-load-model).
- **Islands and errors.** A part without a slack bus makes $J$ singular. A good program says which
  buses, instead of "singular matrix".

If you wrote this for a course, compare the elements of your Jacobian too. For up to 14 buses,
[Load flow, step by step](/engineer/newton-raphson) shows the matrix of every iteration, and in Python
`openflux.matrices.jacobian(network)` gives the matrix at the solution (it needs SciPy), with the
buses in the order of the network instead of PV buses first. Its inverse gives [the change of every voltage per MW
and Mvar](/learn/guides/voltage-sensitivity-python). One iteration worked out by
hand is in [the lesson](/learn/power-flow-fundamentals/power-flow).

With more measurements than unknowns, the same matrix finds the voltages and the meter that is wrong:
[state estimation](/learn/guides/state-estimation-python).

::tool[Change the 14-bus network and watch it solve]{href="/engineer/grid?case=pglib_case14_ieee"}
