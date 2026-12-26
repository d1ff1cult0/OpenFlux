# Power system state estimation in Python: weighted least squares and bad data

A control room does not know the voltages of its network. It has meters, and every meter is a little wrong. State
estimation finds the voltages that fit all of them best, and it finds the meter that is very wrong. This guide writes
it in NumPy for the IEEE 14-bus system: weighted least squares, the chi-square test, and the largest normalized
residual. pandapower's estimator gives the same voltages.

```sh
pip install openflux-engine scipy --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
```

## Meters for a network

The measurements here are synthetic. A power flow gives the true state, and random errors are added to it. That way the
estimate can be compared with the truth, which nobody can do in a real network.

```python
import numpy as np
import openflux
from openflux.matrices import admittance

net = openflux.load("example:ieee14")
truth = openflux.solve(net)
v_true = truth.buses["vm_pu"] * np.exp(1j * np.radians(truth.buses["va_deg"]))

bus = {number: i for i, number in enumerate(truth.buses["id"])}
start = [bus[b] for b in truth.branches["from"]]
Y = admittance(net)
n, m = Y.bus.shape[0], Y.from_end.shape[0]
```

A meter can read the size of a voltage, or the active or reactive power into a bus or into a line. All of
those follow from the complex voltages $V$. With the admittances of buses and line ends under each other in one matrix $A$,
the power at every place is $S = V \cdot (AV)^*$:

```python
A = np.vstack([Y.bus.toarray(), Y.from_end.toarray()])
at = np.array([*range(n), *start])    # the bus of each power

def h(V):
    """What meters without errors would show, in per unit."""
    S = V[at] * np.conj(A @ V)
    return np.concatenate([np.abs(V), S.real, S.imag])

names = [f"V at bus {b}" for b in bus]
for quantity in "PQ":
    names += [f"{quantity} into bus {b}" for b in bus]
    names += [f"{quantity} of {a}-{b}" for a, b in zip(truth.branches["from"], truth.branches["to"])]
```

Voltage meters get a standard deviation of 0.004 pu, those at the buses 1 MW and those in the lines 0.8 MW. Only bus 1 has
its voltage measured:

```python
sigma = np.array([0.004] * n + ([0.010] * n + [0.008] * m) * 2)
measured = np.ones(len(names), dtype=bool)
measured[1:n] = False

rng = np.random.default_rng(1)
z = h(v_true) + sigma * rng.standard_normal(len(sigma))
print(f"{measured.sum()} measurements for {2 * n - 1} unknowns")
```

```text
69 measurements for 27 unknowns
```

The unknowns are 14 voltages and 13 angles, as the angle of bus 1 is zero by choice. There are 2.6 times as many
measurements as needed. That redundancy makes everything below possible.

## Weighted least squares

The estimate minimizes the squares of the differences, each divided by the variance of its meter, so that a good meter counts for more:

$$
J(x) = \sum_i \frac{\left(z_i - h_i(x)\right)^2}{\sigma_i^2}
$$

Each step replaces $h$ by its tangent, with $H = \partial h / \partial x$ and $W = \mathrm{diag}(1/\sigma^2)$, and solves the *normal equations*:

$$
\left(H^T W H\right) \Delta x = H^T W \left(z - h(x)\right)
$$

The matrix $H^T W H$ is called the gain matrix. $H$ is much like the Jacobian of a power flow, with a row for every meter:

```python
def jacobian(V):
    own = np.eye(n)[at]
    current, u = (A @ V)[:, None], V / np.abs(V)
    by_angle = 1j * (np.conj(current) * own * V - V[at][:, None] * np.conj(A * V))
    by_size = np.conj(current) * own * u + V[at][:, None] * np.conj(A * u)
    return np.block([[np.zeros((n, n)), np.eye(n)],
                     [by_angle.real, by_size.real],
                     [by_angle.imag, by_size.imag]])

free = np.arange(2 * n) != bus[1]    # all but the angle of bus 1

def J(z, use, V):
    return np.sum(((z - h(V))[use] / sigma[use]) ** 2)

def estimate(z, use, show=False):
    V, w = np.ones(n, dtype=complex), 1 / sigma[use] ** 2
    for step in range(1, 21):
        H = jacobian(V)[use][:, free]
        dx = np.zeros(2 * n)
        dx[free] = np.linalg.solve(H.T * w @ H, H.T @ (w * (z - h(V))[use]))
        V = (np.abs(V) + dx[n:]) * np.exp(1j * (np.angle(V) + dx[:n]))
        if show:
            print(f"step {step}: largest change {abs(dx).max():.0e}, J = {J(z, use, V):.2f}")
        if abs(dx).max() < 1e-6:
            return V
    raise RuntimeError("no convergence")

V = estimate(z, measured, show=True)
```

```text
step 1: largest change 3e-01, J = 774.47
step 2: largest change 4e-02, J = 34.54
step 3: largest change 4e-04, J = 34.27
step 4: largest change 4e-07, J = 34.27
```

From a flat start it takes a few steps, as Newton's method does. Is the result better than the meters?

```python
def rms(x):
    return 100 * np.sqrt(np.mean(x ** 2))        # MW

buses, lines = slice(n, 2 * n), slice(2 * n, 2 * n + m)
for name, part in (("P into the buses", buses), ("P of the lines", lines)):
    print(f"{name}: meters {rms((z - h(v_true))[part]):.2f} MW off, estimate {rms((h(V) - h(v_true))[part]):.2f} MW")
print(f"voltages: at most {abs(abs(V) - abs(v_true)).max():.4f} pu and {np.degrees(abs(np.angle(V / v_true))).max():.2f} degrees off")
```

```text
P into the buses: meters 1.04 MW off, estimate 0.66 MW
P of the lines: meters 0.74 MW off, estimate 0.33 MW
voltages: at most 0.0024 pu and 0.08 degrees off
```

The error of the line flows is less than half that of the meters, because every flow is also in the readings around it. The voltages all lean on
one meter: if that one reads high, they are all high.

## Is there a bad meter?

If all errors are as large as their $\sigma$ says, $J$ follows a chi-square distribution. Its degrees of freedom are the measurements
minus the unknowns. A value above the 95 % limit is suspicious:

```python
from scipy.stats import chi2

def test(z, use, V):
    freedom = use.sum() - free.sum()
    limit = chi2.ppf(0.95, freedom)
    value = J(z, use, V)
    print(f"J = {value:.1f}, limit {limit:.1f} for {freedom} degrees of freedom:", "bad data" if value > limit else "fine")

test(z, measured, V)
```

```text
J = 34.3, limit 58.1 for 42 degrees of freedom: fine
```

Now connect one meter the wrong way round, a classic mistake. The flow from bus 2 to bus 4 gets the wrong sign:

```python
wrong = z.copy()
k = names.index("P of 2-4")
wrong[k] *= -1
print(f"the meter says {100 * wrong[k]:.1f} MW instead of {100 * z[k]:.1f}")

V_wrong = estimate(wrong, measured)
test(wrong, measured, V_wrong)
print(f"angles up to {np.degrees(abs(np.angle(V_wrong / v_true))).max():.1f} degrees off, line flows up to {100 * abs((h(V_wrong) - h(v_true))[lines]).max():.0f} MW")
```

```text
the meter says -54.2 MW instead of 54.2
J = 16563.9, limit 58.1 for 42 degrees of freedom: bad data
angles up to 2.4 degrees off, line flows up to 13 MW
```

The test says that something is wrong, not what. The largest difference between meter and estimate is a hint, but a bad
meter pulls the estimate towards itself and spoils its neighbours. So divide each residual by its own standard deviation. That comes from the covariance of the residuals:

$$
\Omega = W^{-1} - H \left(H^T W H\right)^{-1} H^T
\qquad
r^N_i = \frac{|r_i|}{\sqrt{\Omega_{ii}}}
$$

```python
def normalized(z, use, V):
    H, s = jacobian(V)[use][:, free], sigma[use]
    omega = s ** 2 - np.sum(H * np.linalg.solve((H.T / s ** 2) @ H, H.T).T, axis=1)
    r = np.zeros(len(z))
    # Without variance, no other meter checks this one.
    r[use] = np.where(omega > 1e-9 * s ** 2, abs((z - h(V))[use]) / np.sqrt(np.maximum(omega, 1e-9 * s ** 2)), 0)
    return r

r = normalized(wrong, measured, V_wrong)
for i in np.argsort(-r)[:4]:
    print(f"{names[i]:<14} {r[i]:6.1f}")
```

```text
P of 2-4        128.6
P into bus 2     42.9
P into bus 4     26.7
P into bus 1     15.2
```

A value above 3 is suspicious, and the largest one belongs to the culprit. Take only that one out and
estimate again. The others were large because of it:

```python
use = measured.copy()
use[np.argmax(r)] = False
V_clean = estimate(wrong, use)
test(wrong, use, V_clean)
print(f"flow 2-4 from the other meters: {100 * h(V_clean)[k]:.1f} MW, true {100 * h(v_true)[k]:.1f} MW")
```

```text
J = 32.6, limit 56.9 for 41 degrees of freedom: fine
flow 2-4 from the other meters: 55.3 MW, true 55.1 MW
```

The estimate even says what the broken meter should have shown.

## How often is the alarm false?

At a 95 % limit, 5 % of the good sets should fail the test. Try a thousand:

```python
limit = chi2.ppf(0.95, measured.sum() - free.sum())
alarms = 0
for _ in range(1000):
    sample = h(v_true) + sigma * rng.standard_normal(len(sigma))
    alarms += J(sample, measured, estimate(sample, measured)) > limit
print(f"{alarms / 10:.1f} % false alarms")
```

```text
4.4 % false alarms
```

An estimator that runs every minute with this limit gives several false alarms per hour. That is why 99 % is common too.

## Without redundancy it is a power flow

Keep the voltage of bus 1, and P and Q into every other bus. Those are 27 measurements for 27 unknowns, and exactly the
data of a power flow in which bus 1 is the slack and all others are PQ buses:

```python
few = np.array([name == "V at bus 1" or ("into" in name and name != "P into bus 1" and name != "Q into bus 1") for name in names])
V_few = estimate(z, few)
print(f"{few.sum()} measurements, rank {np.linalg.matrix_rank(jacobian(V_few)[few][:, free])}, J = {J(z, few, V_few):.1f}")
print(f"P of the lines: {rms((h(V_few) - h(v_true))[lines]):.2f} MW off")
```

```text
27 measurements, rank 27, J = 0.0
P of the lines: 1.24 MW off
```

$J$ is zero: the voltages fit every meter exactly, also a wrong one. No test can find bad data here, and the flows are less
accurate than the line meters themselves. A power flow trusts its input; state estimation checks it.

The rank says whether the network is *observable*. If it is below the number of unknowns, a part of the network has no
measurements that fix its voltages, and the gain matrix is singular. Operators then add *pseudo-measurements*, such as the usual load of a substation,
with a large $\sigma$.

## The same in pandapower

pandapower has an estimator in `pandapower.estimation`. With the same 69 measurements it gives the same voltages, within
$10^{-10}$ pu and degrees. Two things to look out for:

- `create_measurement` takes powers in MW and Mvar, with a standard deviation in the same unit.
- Power measured **at a bus** counts consumption as positive there. So the values of `P into bus` change sign, and those of lines do not.

## What real estimators add

- **Zero injections.** A bus without load or generation has P = Q = 0, exactly. As a measurement with a tiny $\sigma$ this
  makes the gain matrix ill-conditioned. Equality constraints avoid that.
- **Orthogonal factorization.** $H^T W H$ squares the condition number of the problem. A QR factorization of $\sqrt{W} H$ does not.
- **Several bad meters.** Taking out the largest residual and repeating works if the errors do not support each other.
  If two neighbours are wrong in a way that fits, the test can blame a good meter.
- **The wrong topology.** If a breaker is open and the model has it closed, no meter is wrong, and still many residuals are large at one place.
- **Sparse matrices.** Here everything is dense for readability. For thousands of buses, use the sparse matrices that `admittance` returns.

::tool[Open the IEEE 14-bus network and see the flows that the meters measure]{href="/engineer/grid?case=pglib_case14_ieee"}

The power flow with the same matrices is in [Write a Newton-Raphson power flow in Python](/learn/guides/newton-raphson-python), and
[The Y-bus matrix in Python](/learn/guides/y-bus-python) builds the admittances. The method is from F. C. Schweppe and J. Wildes, *Power System
Static-State Estimation, Part I*, IEEE Transactions on Power Apparatus and Systems, 1970.
