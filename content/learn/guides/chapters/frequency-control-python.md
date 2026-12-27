# Load frequency control in Python: droop, inertia and AGC

Switch on a large load, and the frequency of the whole grid falls. Three things then act one after the other: the inertia of the machines slows the fall, the droop of the governors stops it, and secondary control, also called automatic
generation control (AGC), brings the frequency back. This guide simulates all three with NumPy and SciPy, first for one area and then for two with a line between them. It also finds how far each setting can go before the control itself becomes unstable.

![Frequency against time in the first 30 seconds after a load step. All three curves fall to a lowest point within two seconds. Without secondary control the frequency stays below 50 hertz, with it the frequency returns to 50 hertz, and with an inertia constant of 2 instead of 5 seconds it falls deeper and swings longer.](frequency-control.svg "The area of this guide after a load step of 20 % of its rating, from the code below. The gain of the secondary control is 2.")

It needs NumPy and SciPy:

```sh
pip install numpy scipy
```

## Where the frequency settles

A governor with a droop of 4 % takes its generator from zero to rated power when the frequency drops by 4 %. That makes a number of megawatts per hertz, and all generators see the same frequency. Take
[a worked example](https://www.engineeringdevotion.com/electric-power-systems/lecture/chapter-33-load-frequency-control-and-automatic-generation-control.html) with two generators and 30 MW of extra load:

```python
import numpy as np

rated = np.array([100, 200])          # MW
output = np.array([50, 100])          # MW, before the change
droop = np.array([0.04, 0.05])
f0, change = 50, 30                   # Hz, MW

per_hz = rated / (droop * f0)         # MW per Hz
df = -change / per_hz.sum()
print("response:", per_hz, "MW/Hz")
print(f"frequency: {f0 + df:.3f} Hz")
print("output:", (output - per_hz * df).round(2), "MW")
```

```text
response: [50. 80.] MW/Hz
frequency: 49.769 Hz
output: [ 61.54 118.46] MW
```

These are the numbers of the example. The frequency does not come back to 50 Hz by itself: a governor with droop only gives more when the frequency is lower.
The [calculator](https://openflux.eu/engineer/frequency-control) does the same with limits on the output.

## The first seconds

Before the governors react, the power comes from the rotating masses. In per unit, with the inertia constant $H$ in seconds and the damping $D$ of the load:

$$
2H \frac{d\,\Delta f}{dt} = \Delta P_m - \Delta P_L - D\,\Delta f
$$

The governor moves the valve with a time constant $T_g$, and the turbine follows the valve with $T_t$:

$$
T_g \frac{d\,\Delta P_v}{dt} = -\frac{\Delta f}{R} - \Delta P_v, \qquad T_t \frac{d\,\Delta P_m}{dt} = \Delta P_v - \Delta P_m
$$

That is linear, so with the states in one vector it is $\dot x = A x + b$. A step of any length is then exact with the matrix exponential, and there is no integration error to think about:

```python
from scipy.linalg import expm

def area(H=5, D=0.8, R=0.05, Tg=0.2, Tt=0.5, Ki=0):
    """States: frequency, mechanical power, valve, set point of the secondary control. All in per unit."""
    return np.array([[-D / (2 * H), 1 / (2 * H), 0, 0],
                     [0, -1 / Tt, 1 / Tt, 0],
                     [-1 / (R * Tg), 0, -1 / Tg, 1 / Tg],
                     [-Ki, 0, 0, 0]])

def simulate(A, b, seconds, dt=0.001):
    """x at every step of dt, from rest."""
    n = len(b)
    step = expm(np.block([[A, b[:, None]], [np.zeros((1, n + 1))]]) * dt)
    x = np.zeros((round(seconds / dt) + 1, n + 1))
    x[0, -1] = 1
    for k in range(len(x) - 1):
        x[k + 1] = step @ x[k]
    return np.arange(len(x)) * dt, x[:, :n]

def load_step(size, H=5):
    return np.array([-size / (2 * H), 0, 0, 0])

t, x = simulate(area(), load_step(0.2), 30)
f = f0 * (1 + x[:, 0])
print(f"first slope: {(f[1] - f[0]) / t[1]:.2f} Hz/s")
print(f"lowest:      {f.min():.3f} Hz after {t[f.argmin()]:.2f} s")
print(f"settles at:  {f[-1]:.3f} Hz")
```

```text
first slope: -1.00 Hz/s
lowest:      49.256 Hz after 1.22 s
settles at:  49.519 Hz
```

The values of $H$, $D$, $R$ and the time constants are those of [a paper](https://tijer.org/tijer/papers/TIJER1708005.pdf) that gives the transfer function of this area as well. For a load step of 0.2 per unit it is

$$
\Delta f(s) = \frac{-0.2}{s} \cdot \frac{0.1 s^2 + 0.7 s + 1}{s^3 + 7.08 s^2 + 10.56 s + 20.8}
$$

so there is something to compare with:

```python
from scipy.signal import lti

_, published = lti([-0.1, -0.7, -1], [1, 7.08, 10.56, 20.8]).step(T=t)
print(f"largest difference: {np.abs(0.2 * published - x[:, 0]).max():.0e} per unit")
```

```text
largest difference: 5e-16 per unit
```

## What inertia changes, and what it does not

```python
print(" H, s  slope, Hz/s  lowest, Hz  settles, Hz")
for H in (2, 3, 4, 5, 6, 8):
    t, x = simulate(area(H=H), load_step(0.2, H), 60)
    f = f0 * (1 + x[:, 0])
    print(f"{H:5}  {-0.2 * f0 / (2 * H):11.2f}  {f.min():10.2f}  {f[-1]:11.2f}")
```

```text
 H, s  slope, Hz/s  lowest, Hz  settles, Hz
    2        -2.50       48.84        49.52
    3        -1.67       49.05        49.52
    4        -1.25       49.18        49.52
    5        -1.00       49.26        49.52
    6        -0.83       49.31        49.52
    8        -0.62       49.39        49.52
```

The last column does not move: where the frequency settles depends on droop and damping only. With less inertia the same step makes it fall faster and deeper. Generators behind converters, such as solar panels and most wind turbines, bring no inertia unless their control imitates it.

## How small the droop can be

A smaller droop leaves a smaller error, so why not take 1 %? Because the governor and the turbine are late. By the time the extra power arrives, the frequency has changed already. The eigenvalues of $A$ tell when that goes wrong: with one in the right half-plane, every disturbance grows.

```python
from scipy.optimize import brentq

def growth(**settings):
    """Largest real part of the eigenvalues; without secondary control its idle state is left out."""
    A = area(**settings)
    return np.linalg.eigvals(A if settings.get("Ki") else A[:3, :3]).real.max()

for H in (2, 5, 8):
    print(f"H = {H} s: stable above a droop of {100 * brentq(lambda R: growth(H=H, R=R), 0.002, 0.2):.2f} %")
```

```text
H = 2 s: stable above a droop of 3.12 %
H = 5 s: stable above a droop of 1.35 %
H = 8 s: stable above a droop of 0.86 %
```

By hand, the criterion of Routh gives the same for $H = 5$: the denominator $s^3 + 7.08 s^2 + 10.56 s + (0.8 + 1/R)$ is stable as long as the last number is below $7.08 \times 10.56 = 74.76$, so $R > 1/73.96 = 1.35\ \%$.
Note the other values as well: with less inertia, the droop has to be larger.

## Back to 50 Hz: secondary control

Something has to move the set points of the generators until the error is gone. An integrator does that: it keeps adding as long as the frequency is off. In the model it is the fourth state, with the gain $K_i$:

$$
\frac{d\,\Delta P_\text{ref}}{dt} = -K_i\, \Delta f
$$

```python
print("  Ki  lowest, Hz  after 10 s  after 30 s  after 60 s")
for Ki in (0, 2, 5, 10, 15):
    t, x = simulate(area(Ki=Ki), load_step(0.2), 60)
    f = f0 * (1 + x[:, 0])
    print(f"{Ki:4}  {f.min():10.3f}  {f[10_000]:10.3f}  {f[30_000]:10.3f}  {f[60_000]:10.3f}")
print(f"stable up to Ki = {brentq(lambda Ki: growth(Ki=Ki), 1, 100):.2f}")
```

```text
  Ki  lowest, Hz  after 10 s  after 30 s  after 60 s
   0      49.256      49.521      49.519      49.519
   2      49.267      49.822      49.976      49.999
   5      49.283      49.970      50.000      50.000
  10      49.304      50.009      50.000      50.000
  15      49.322      50.065      50.002      50.000
stable up to Ki = 22.39
```

The lowest point hardly changes: secondary control comes too late for that. It decides how long the frequency stays off. More gain is faster at first, and then it starts to swing.

## Two areas with a line between them

Two countries share one frequency, and each pays for its own generation. When the load rises in area 1, generators in both areas react by droop, and power flows from area 2 to area 1. Afterwards area 1 should take over the whole change, and the flow should go back to what was agreed.

The secondary control of each area therefore does not look at the frequency alone, but at its *area control error*:

$$
\mathrm{ACE}_1 = \Delta P_{12} + B_1\, \Delta f_1, \qquad B_1 = \frac{1}{R_1} + D_1
$$

With this $B$, the error is zero for a change that happened elsewhere, once the droop has settled: the area sees that the export and the frequency fit together, and does nothing.

The line adds one state. Its flow grows as the angle between the areas grows, which is the integral of the difference in frequency:

```python
def two_areas(bias, tie=1.0, Ki=0.3, synchronizing=2.0, other=None):
    """Two equal areas; `tie` = 0 leaves the flow out of the control error. The last state is the flow from 1 to 2."""
    A = np.zeros((9, 9))
    A[:4, :4] = A[4:8, 4:8] = area()
    A[0, 8], A[4, 8] = -1 / 10, 1 / 10        # 2 H = 10 s
    A[8, 0], A[8, 4] = synchronizing, -synchronizing
    A[3, 0], A[7, 4] = -Ki * bias, -Ki * bias
    A[3, 8], A[7, 8] = -Ki * tie, Ki * tie
    return A

b = np.zeros(9)
b[0] = -0.1 / 10                              # 0.1 per unit more load in area 1
B = 1 / 0.05 + 0.8

def report(name, A, seconds=(5, 20, 120)):
    t, x = simulate(A, b, max(seconds), dt=0.01)
    assert np.linalg.eigvals(A).real.max() < 1e-9
    print(name)
    for s in seconds:
        f1, p1, _, _, f2, p2, _, _, flow = x[round(s / 0.01)]
        print(f"  {s:3} s: {f0 * (1 + f1):.3f} Hz, generation {p1 + 0:.3f} and {round(p2, 3) + 0:.3f}, flow 1 to 2 {round(flow, 3) + 0:.3f}")

report("droop only", two_areas(B, Ki=0))
report("frequency and flow", two_areas(B))
report("frequency only", two_areas(B, tie=0))
```

```text
droop only
    5 s: 49.820 Hz, generation 0.072 and 0.026, flow 1 to 2 -0.031
   20 s: 49.877 Hz, generation 0.049 and 0.047, flow 1 to 2 -0.049
  120 s: 49.880 Hz, generation 0.048 and 0.048, flow 1 to 2 -0.050
frequency and flow
    5 s: 49.948 Hz, generation 0.093 and 0.010, flow 1 to 2 -0.015
   20 s: 50.003 Hz, generation 0.099 and 0.001, flow 1 to 2 -0.001
  120 s: 50.000 Hz, generation 0.100 and 0.000, flow 1 to 2 0.000
frequency only
    5 s: 49.930 Hz, generation 0.090 and 0.014, flow 1 to 2 -0.019
   20 s: 50.000 Hz, generation 0.080 and 0.020, flow 1 to 2 -0.020
  120 s: 50.000 Hz, generation 0.080 and 0.020, flow 1 to 2 -0.020
```

With droop only, both areas give half of the change for good, and the frequency stays low. With the control error, area 1 ends up with all of it and the flow returns to zero.

The last case is the surprising one. Controlling on frequency alone does bring back 50 Hz, but area 2 keeps giving a fifth of the change. Both integrators stop as soon as the frequency is right, wherever they happen to be, and nothing in the control says that they have the wrong share. **A right frequency does not mean a right exchange.**

## What is not in here

- **Limits.** Real generators have a largest output and a largest change per minute. With those, the model is no longer linear, and `expm` has to make place for `scipy.integrate.solve_ivp`.
- **Other turbines.** A steam turbine with reheat has one more time constant, and in a hydro turbine the power first goes the wrong way when the gate opens. Both make the lowest point deeper. Add a row and a column to `area` for each state.
- **The speed of real secondary control.** The gains above bring the frequency back within a minute, to keep the figures short. Real secondary control works in steps of seconds and takes minutes.
- **The network.** Each area has a single frequency here. In the first seconds after a fault the machines swing against each other: [transient stability in Python](/learn/guides/transient-stability-python).

To check your own exercise, use the [frequency control calculator](https://openflux.eu/engineer/frequency-control), or [practise the droop of two generators](https://openflux.eu/learn/practice/droop) with new numbers every time.

## Sources

- EngineeringDevotion, [*Load frequency control and automatic generation control*](https://www.engineeringdevotion.com/electric-power-systems/lecture/chapter-33-load-frequency-control-and-automatic-generation-control.html): the example with two generators.
- TIJER 4 (2017) 8, [paper 1708005](https://tijer.org/tijer/papers/TIJER1708005.pdf): the constants of the single area and its transfer function. The two areas and the gains are our own.
