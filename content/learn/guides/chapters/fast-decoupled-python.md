# Fast decoupled load flow in Python

Newton-Raphson builds and factorizes a new Jacobian in every iteration. The fast decoupled load flow of
Stott and Alsaç (1974) replaces it by two constant matrices, which are factorized once. It needs more
iterations, but each one is almost free. This guide writes it in some 30 lines, checks it, and measures what
courses usually only state: how many iterations it takes, whether it is faster, and when it fails.

## Two assumptions

In a transmission network the angles at the two ends of a line are close together, and the reactance is much larger than the
resistance. Then the active power depends mostly on the angles, and the reactive power mostly on the voltages.
Two of the four blocks of the [Jacobian](/learn/power-flow-fundamentals/power-flow) are small and are left out, and
what remains hardly changes from one iteration to the next:

$$
\frac{\Delta P}{V} = B' \, \Delta\theta, \qquad \frac{\Delta Q}{V} = B'' \, \Delta V.
$$

$B'$ has a row for every bus except the slack bus, $B''$ only for the PQ buses. Both come from the imaginary part of
the admittance matrix, with some parts left out:

| | $B'$ (angles) | $B''$ (voltages) |
|---|---|---|
| Shunts and line charging | left out | kept |
| Tap ratios | left out | kept |
| Phase shifts | left out | left out |
| Resistance, scheme XB | **left out** | kept |
| Resistance, scheme BX | kept | **left out** |

Many books simply take both matrices from the imaginary part of the Y-bus. The page [Load flow, step by
step](/engineer/newton-raphson) shows that version with every number, for an exercise by hand. [Below](#how-many-iterations-and-is-it-faster) is what it does
on larger networks.

XB is the original. Van Amerongen found in 1989 that BX, the other way round, is better with high resistances. The
mismatches $\Delta P$ and $\Delta Q$ are always those of the full equations. The approximation is only in the steps, so
**the answer is exact**.

## The data

```sh
pip install openflux-engine scipy --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.13.0
curl -O https://openflux.eu/cases/pglib_case14_ieee.m
curl -O https://openflux.eu/cases/pglib_case30_ieee.m
curl -O https://openflux.eu/cases/pglib_case57_ieee.m
curl -O https://openflux.eu/cases/pglib_case118_ieee.m
curl -O https://openflux.eu/cases/pglib_case2383wp_k.m
curl -O https://raw.githubusercontent.com/MATPOWER/matpower/master/data/case33bw.m
```

```python
import numpy as np
import openflux
from openflux.matrices import admittance
from scipy.sparse.linalg import splu

def data(network):
    """Admittance matrix, power into every bus, voltage set points, and the kind of every bus."""
    case = network.to_dict()
    number = {bus["id"]: i for i, bus in enumerate(case["buses"])}
    kind = np.array([bus["kind"] for bus in case["buses"]])
    S, V = np.zeros(len(number), dtype=complex), np.ones(len(number))
    for load in case["loads"]:
        S[number[load["bus"]]] -= complex(load["p_mw"], load["q_mvar"]) / case["base_mva"]
    for gen in case["generators"]:
        if gen["in_service"]:
            i = number[gen["bus"]]
            S[i] += gen["p_mw"] / case["base_mva"]
            if kind[i] != "pq":
                V[i] = gen["vm_setpoint_pu"]
    return admittance(network).bus.tocsr(), S, V, kind
```

For the two matrices, change the network and take its admittance matrix. So there is no second way to build one:

```python
def susceptance(network, shunts=True, **changes):
    case = network.to_dict()
    for branch in case["branches"]:
        branch.update(changes)
    if not shunts:
        case["shunts"] = []
    return -admittance(openflux.Network.from_dict(case)).bus.imag.tocsc()

def b_matrices(network, scheme="XB"):
    if scheme == "Y-bus":                            # the version in many books
        return 2 * (susceptance(network),)
    no_r = {"r_pu": 0.0}
    B1 = susceptance(network, shunts=False, b_pu=0.0, tap_ratio=1.0, phase_shift_deg=0.0,
                     **(no_r if scheme == "XB" else {}))
    B2 = susceptance(network, phase_shift_deg=0.0, **(no_r if scheme == "BX" else {}))
    return B1, B2
```

## The method

```python
def fast_decoupled(network, scheme="XB", tolerance=1e-8, iterations=200):
    Y, S, vm, kind = data(network)
    va = np.zeros(len(vm))                           # flat start: every angle is 0
    free, pq = np.flatnonzero(kind != "slack"), np.flatnonzero(kind == "pq")
    B1, B2 = b_matrices(network, scheme)
    solve_p = splu(B1[free][:, free]).solve          # factorized once
    solve_q = splu(B2[pq][:, pq]).solve

    def mismatch():
        V = vm * np.exp(1j * va)
        return S - V * np.conj(Y @ V)

    errors = []
    while len(errors) < iterations:
        va[free] += solve_p(mismatch()[free].real / vm[free])     # half an iteration: angles
        vm[pq] += solve_q(mismatch()[pq].imag / vm[pq])           # the other half: voltages
        rest = mismatch()
        errors.append(max(abs(rest[free].real).max(), abs(rest[pq].imag).max(initial=0)))
        if errors[-1] < tolerance:
            return vm * np.exp(1j * va), errors
        if not errors[-1] < 1e6:
            break
    return None, errors
```

The second half uses the angles that the first half has just found. That matters: with one mismatch for both halves it needs
30 iterations instead of 11 on the network below.

```python
network = openflux.load("pglib_case14_ieee.m")
result = openflux.solve(network)
for scheme in ("XB", "BX"):
    V, errors = fast_decoupled(network, scheme)
    print(f"{scheme}: {len(errors)} iterations, largest difference "
          f"{abs(abs(V) - result.buses['vm_pu']).max():.0e} pu, "
          f"{abs(np.degrees(np.angle(V)) - result.buses['va_deg']).max():.0e} degrees")
print("mismatch with XB:", " ".join(f"{e:.0e}" for e in fast_decoupled(network)[1]))
```

```text
XB: 11 iterations, largest difference 4e-12 pu, 1e-08 degrees
BX: 8 iterations, largest difference 3e-11 pu, 2e-08 degrees
mismatch with XB: 2e-01 3e-02 5e-03 8e-04 1e-04 2e-05 3e-06 5e-07 8e-08 1e-08 2e-09
```

Every iteration leaves about the same part of the error. Newton-Raphson squares its error instead, and
[Gauss-Seidel](/learn/guides/gauss-seidel-python) needs 179 sweeps for less accuracy on this network.

The first half of the first iteration of XB is close to a [DC power flow](/learn/guides/dc-power-flow-python), which has the same
matrix apart from the tap ratios.

## How many iterations, and is it faster?

```python
def compare(network, schemes=("XB", "BX")):
    newton = openflux.solve(network, flat_start=True, max_iterations=50)
    counts = [newton.document["convergence"]["iterations"] if newton.status == "converged" else "--"]
    for scheme in schemes:
        V, errors = fast_decoupled(network, scheme)
        counts.append("--" if V is None else len(errors))
    return "".join(f"{count:>8}" for count in counts)

print("                Newton      XB      BX   Y-bus")
for file in ("case14_ieee", "case30_ieee", "case57_ieee", "case118_ieee", "case2383wp_k"):
    print(f"{file:14s}" + compare(openflux.load(f"pglib_{file}.m"), ("XB", "BX", "Y-bus")))
```

```text
                Newton      XB      BX   Y-bus
case14_ieee          4      11       8      32
case30_ieee          4      11       8      31
case57_ieee          4       9      10      --
case118_ieee         4      13      11      --
case2383wp_k         5      16      14      68
```

`--` means no solution within 200 iterations. With XB or BX the number hardly grows with the network, unlike with Gauss-Seidel,
and is about three times that of Newton-Raphson. **With both matrices straight from the Y-bus the method is much worse**, and fails with 57 and
118 buses: leaving out the resistance in one of the two is not a detail.

An iteration is much cheaper than one of Newton-Raphson. Here is the factorization, on 2,383 buses:

```python
from time import perf_counter

def fastest(function, times=20):
    best = np.inf
    for _ in range(times):
        start = perf_counter()
        function()
        best = min(best, perf_counter() - start)
    return 1000 * best

polish = openflux.load("pglib_case2383wp_k.m")
Y, S, vm, kind = data(polish)
free, pq = np.flatnonzero(kind != "slack"), np.flatnonzero(kind == "pq")
B1, B2 = b_matrices(polish)
B1, B2 = B1[free][:, free], B2[pq][:, pq]
solve_p, solve_q = splu(B1).solve, splu(B2).solve
print(f"factorize B' and B'', once:   {fastest(lambda: (splu(B1), splu(B2))):5.1f} ms")
print(f"solve with them, per iteration: {fastest(lambda: (solve_p(S[free].real), solve_q(S[pq].imag))):3.1f} ms")
```

```text
factorize B' and B'', once:     4.5 ms
solve with them, per iteration: 0.3 ms
```

The Jacobian of this network takes 7 to 8 ms with the same SciPy function, in every iteration. In all, a
Newton-Raphson in plain SciPy took 57 ms for its 5 iterations on our computer, and the fast decoupled method 15 ms for 14
(scheme BX, without the time to build the two matrices). In compiled programs that reuse the ordering of the matrix the difference is smaller. The method pays off most
where many similar cases follow each other, such as in outage screening, since the matrices can stay as they are.

## When it fails: resistance

Cables and distribution lines have as much resistance as reactance, or more. Turn every impedance of the 14-bus network and of
[the 33-bus feeder](/learn/guides/backward-forward-sweep) to a given $R/X$, with $|Z|$ as it was:

```python
def with_ratio(network, ratio):
    case = network.to_dict()
    for branch in case["branches"]:
        z = np.hypot(branch["r_pu"], branch["x_pu"])
        branch["x_pu"] = z / np.hypot(1, ratio)
        branch["r_pu"] = ratio * branch["x_pu"]
    return openflux.Network.from_dict(case)

feeder = openflux.load("case33bw.m")
print("            14 buses                    33-bus feeder")
print(" R/X  Newton      XB      BX    Newton      XB      BX")
for ratio in (0.1, 0.3, 0.5, 1, 2, 5):
    print(f"{ratio:4}" + compare(with_ratio(network, ratio)) + "  " + compare(with_ratio(feeder, ratio)))
```

```text
            14 buses                    33-bus feeder
 R/X  Newton      XB      BX    Newton      XB      BX
 0.1       4       6       6         3       6       6
 0.3       4      11       8         3       7       7
 0.5       4      17      11         3       8       8
   1       4      49      21         3      11      11
   2      --      --      --         3      15      13
   5      --      --      --         3      22      18
```

- **BX copes better than XB**, as Van Amerongen said. Without much resistance they are the same.
- With $R/X = 2$ the 14-bus network can carry only 60 % of its load, so there is no solution for Newton-Raphson to find either.
- The feeder is solved even with $R/X = 5$. Its lines are short and the drops small, so the method only gets slower. "It
  does not work for distribution networks" is too strong, but there it has no advantage left.

## When it fails: close to the limit

Raise all loads and generators together, up to where the 118-bus network cannot carry more:

```python
large = openflux.load("pglib_case118_ieee.m")
limit = 1 + openflux.maximum_loading(large).summary["lambda_max"]
print(f"largest load: {limit:.3f} times the present one")
print("load    Newton      XB      BX")
for factor in (0.5, 1, 1.5, 1.8, 2, 2.03):
    case = large.to_dict()
    for load in case["loads"]:
        load["p_mw"] *= factor
        load["q_mvar"] *= factor
    for gen in case["generators"]:
        gen["p_mw"] *= factor
    print(f"{factor:4}" + compare(openflux.Network.from_dict(case)))
```

```text
largest load: 2.043 times the present one
load    Newton      XB      BX
 0.5       4       9       7
   1       4      13      11
 1.5       5      20      19
 1.8       5      33      32
   2       7      85      82
2.03       7     152     148
```

The matrices are those of an unloaded network. Under heavy load the angles are large and the voltages low, and the
steps no longer fit. If the method does not converge, that says nothing about whether there is a solution: check with
Newton-Raphson, or draw the [PV curve](/learn/guides/pv-curve).

## In other programs

MATPOWER has both schemes (`pf.alg` `'FDXB'` and `'FDBX'`), and so has pandapower (`algorithm="fdbx"` and `"fdxb"`). OpenFlux has only
Newton-Raphson, with the ordering of the matrix reused between iterations; with that, speed is no reason
for a second method.

If you have not written a load flow before, start with [Newton-Raphson](/learn/guides/newton-raphson-python).

::tool[Solve your own network in the browser]{href="/engineer/grid"}
