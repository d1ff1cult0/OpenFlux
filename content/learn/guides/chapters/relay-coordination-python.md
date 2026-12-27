# Overcurrent relay coordination in Python: a linear program

The relay nearest a fault should trip first, and the one behind it only if that fails. On a feeder you can set the relays one by one, from the end to the source. In a loop every relay
is the backup of another, and there the settings follow from a small linear program. This guide does both with SciPy. Then it solves the 3-bus test case that many papers
use to compare optimization methods. With fixed pick-up currents, no coordination rule turns out to be active in it.

![Trip time against current for three relays in series, on logarithmic axes. The curves lie above each other, and at the largest fault current of each lower relay the next one trips 0.3 seconds later.](relay-coordination.svg "The three relays of the feeder below, with the multipliers of the linear program. Each curve ends at the largest current of a fault just behind its relay.")

It needs NumPy and SciPy:

```sh
pip install numpy scipy
```

## When a relay trips

An inverse-time relay trips faster for a larger current. For the standard inverse curve of IEC 60255, with a time multiplier TMS and a pick-up current $I_s$:

$$
t = \mathrm{TMS} \cdot \frac{0.14}{(I/I_s)^{0.02} - 1}
$$

```python
import numpy as np

def unit_time(current, pickup):
    """Trip time in seconds with a multiplier of 1, for the standard inverse curve."""
    return 0.14 / ((current / pickup) ** 0.02 - 1)

for multiple in (2, 5, 10, 20):
    print(f"{multiple:2} times the pick-up current: {unit_time(multiple, 1):.2f} s")
```

```text
 2 times the pick-up current: 10.03 s
 5 times the pick-up current: 4.28 s
10 times the pick-up current: 2.97 s
20 times the pick-up current: 2.27 s
```

The time is proportional to the multiplier. That is what makes this problem easy: once the pick-up currents are chosen, everything in it is linear. For two relays, the
[calculator](https://openflux.eu/engineer/relay-coordination) shows it step by step, also for other curves.

## Three relays on a feeder

Relay 1 is at the far end and relay 3 at the substation. These are numbers of our own:

```python
pickup = np.array([100, 200, 400])        # A
fault = np.array([1200, 2500, 5000])      # A, largest current for a fault just behind each relay
margin = 0.3                              # s

tms = [0.05]                              # the last relay may be as fast as it can
for k in (1, 2):
    # Relay k waits for relay k - 1, for a fault just behind that one.
    before = tms[k - 1] * unit_time(fault[k - 1], pickup[k - 1])
    tms.append((before + margin) / unit_time(fault[k - 1], pickup[k]))
print("multipliers:", np.round(tms, 4))
```

```text
multipliers: [0.05   0.114  0.1621]
```

Now as a linear program. The multipliers are the unknowns. Each relay should trip as fast as possible for the faults that are its own, so the sum of those times is what we minimize. For every pair, the backup
has to wait:

$$
\text{TMS}_b\, u_b - \text{TMS}_p\, u_p \ge \text{margin}
$$

Here $u$ is the time with a multiplier of 1, for the current that the relay sees in that fault.

```python
from scipy.optimize import linprog

def coordinate(pickup, own, pairs, margin, least, most=1.1):
    """Multipliers with the smallest sum of trip times. `own`: the current of each relay for a fault just behind it.
    `pairs`: (primary, backup, current through the backup for that fault)."""
    cost = unit_time(own, pickup)
    wait = np.zeros((len(pairs), len(pickup)))
    for row, (primary, backup, current) in enumerate(pairs):
        wait[row, backup] = unit_time(current, pickup[backup])
        wait[row, primary] = -cost[primary]
    result = linprog(cost, A_ub=-wait, b_ub=np.full(len(pairs), -margin), bounds=(least, most))
    return result, wait

result, wait = coordinate(pickup, fault, [(0, 1, 1200), (1, 2, 2500)], margin, least=0.05)
print("multipliers:", result.x.round(4))
print("backup trips later by", (wait @ result.x).round(3), "s")
```

```text
multipliers: [0.05   0.114  0.1621]
backup trips later by [0.3 0.3] s
```

The same as by hand. Both rules are active: the margins are exactly 0.3 s, and a smaller margin would make the relays faster.

## Relays in a loop

With a source at more than one bus, a fault is fed from both sides, and every line has a relay at both ends that looks in its own direction. Going around, the relays wait for each other in a circle, so there is no last one to begin with.
The linear program does not mind.

The 3-bus case has three lines and six relays. The data are those in tables 1 to 3 of [Foqha and others (2023)](https://doi.org/10.3390/en16145328), an open access paper. The current transformers and the plug settings give the pick-up currents:

```python
ratio = np.array([300, 200, 200, 300, 200, 400]) / 5
plug = np.array([5.0, 1.5, 5.0, 4.0, 2.0, 2.5])
own = np.array([1978.90, 1525.70, 1683.90, 1815.40, 1499.66, 1766.30])
# primary, backup (counted from 0), current through the backup
pairs = [(0, 4, 175.00), (1, 3, 545.00), (2, 0, 617.22),
         (3, 5, 466.17), (4, 2, 384.00), (5, 1, 145.34)]

result, wait = coordinate(ratio * plug, own, pairs, margin=0.2, least=0.1)
print("multipliers:", result.x.round(4))
print(f"sum of the trip times: {result.fun:.4f} s")
print("backup trips later by", (wait @ result.x).round(3), "s")
```

```text
multipliers: [0.1 0.1 0.1 0.1 0.1 0.1]
sum of the trip times: 1.7804 s
backup trips later by [0.523 0.637 0.642 0.481 0.834 0.47 ] s
```

Look at the multipliers: all six are at their lower limit of 0.1. And look at the last row: every backup waits far longer than the 0.2 s that it must. **No rule of coordination is active.** Leave them all out, and the answer is the same:

```python
print(f"without any pairs: {0.1 * unit_time(own, ratio * plug).sum():.4f} s")
```

```text
without any pairs: 1.7804 s
```

So with these plug settings the case cannot tell a good optimization method from a bad one, as the best answer is to put every multiplier at its limit. The paper reports 1.78039 s for its own method, which is this optimum. It
compares that with 1.92580 s from five earlier methods, which all have 0.1364 for relay 2 and 0.1298 for relay 5. With the data above, nothing asks for those larger values:

```python
earlier = np.array([0.1, 0.1364, 0.1, 0.1, 0.1298, 0.1])
print(f"sum of the trip times: {unit_time(own, ratio * plug) @ earlier:.4f} s")
print(f"relay 2 trips after {0.1364 * unit_time(1525.70, 60):.3f} s, or {0.1 * unit_time(1525.70, 60):.3f} s at the limit")
```

```text
sum of the trip times: 1.9257 s
relay 2 trips after 0.286 s, or 0.209 s at the limit
```

The earlier studies may have had other data or a rule that is not in the table. In any case the difference is one of the problem, and not of the method: a linear program has one lowest cost, and every
solver that is right finds it.

:::note[Try this on your own case]
Print the margins next to the result, as above. If none of them is at its limit, the pairs do not influence the answer.
:::

## With the pick-up currents free

It gets more interesting when the plug settings are unknowns too, here from 1.5 to 5. The trip time is not linear in them. A solver for smooth problems then finds a lowest point near where it starts, not
always the lowest of all, so we start from 50 random places:

```python
from scipy.optimize import minimize

primary, backup = np.array([(p, b) for p, b, _ in pairs]).T
through = np.array([current for _, _, current in pairs])
# A backup must pick up for its smallest current.
highest = np.minimum(5, [0.95 * through[backup == k].min() / ratio[k] for k in range(6)])

def total(x):
    return x[6:] @ unit_time(own, ratio * x[:6])

def margins(x):
    unit = unit_time(through, (ratio * x[:6])[backup])
    return x[6:][backup] * unit - (x[6:] * unit_time(own, ratio * x[:6]))[primary]

rng = np.random.default_rng(1)
found = []
for _ in range(50):
    start = np.r_[rng.uniform(1.5, highest), rng.uniform(0.1, 0.6, 6)]
    r = minimize(total, start, method="SLSQP", options={"maxiter": 500, "ftol": 1e-10},
                 bounds=[(1.5, h) for h in highest] + [(0.1, 1.1)] * 6,
                 constraints={"type": "ineq", "fun": lambda x: margins(x) - 0.2})
    if r.success and margins(r.x).min() > 0.2 - 1e-6:
        found.append(r)
best = min(found, key=lambda r: r.fun)
same = sum(r.fun < best.fun + 1e-5 for r in found)

print(f"{same} of 50 starts end at {best.fun:.5f} s")
print("plug settings:", best.x[:6].round(3))
print("multipliers:  ", best.x[6:].round(3))
print("backup trips later by", margins(best.x).round(3), "s")
```

```text
50 of 50 starts end at 1.36496 s
plug settings: [1.958 1.5   1.795 1.691 1.5   1.5  ]
multipliers:   [0.1 0.1 0.1 0.1 0.1 0.1]
backup trips later by [0.406 0.2   0.2   0.273 0.2   0.531] s
```

Now three margins are at 0.2 s, so here the coordination does matter. Of the three methods that the paper proposes, a genetic algorithm gets to 1.40131 s, a modified firefly algorithm to 1.41385 s, and the two together to 1.36504 s. The standard solver gets just below
that from every start, in about a second for all 50. That does not prove that there is no better answer, but it is a good first thing to try, and the number that another method has to beat.

## What is not in here

- **Other faults.** The pairs above are for three-phase faults close to the primary relay. A smaller current, or a fault at the far end of the line, gives other times. Add a row to `pairs` for each. With different kinds of curves this matters even more, as they can cross.
- **Other states of the network.** With a line out, the currents change, and the same settings have to work. That gives more rows as well, and the problem stays linear.
- **Steps.** Many relays take plug settings and multipliers in steps. Rounding a multiplier up can break the margin of the relay behind it, so check it again, or make it a problem with whole numbers with `scipy.optimize.milp`.
- **The largest multiple.** Many relays keep the same time above some 20 times their pick-up current. Limit `current / pickup` in `unit_time` if yours does.

The fault currents of your own network come from a short-circuit calculation: [short circuits in Python](/learn/guides/short-circuit-python). For a real network, follow the manual of the relay and the rules of the operator.

## Data

- T. Foqha, M. Khammash, S. Alsadi, O. Omari, S. S. Refaat, K. Al-Qawasmi, A. Elrashidi, [*Optimal Coordination of Directional Overcurrent Relays Using Hybrid Firefly-Genetic Algorithm*](https://doi.org/10.3390/en16145328), Energies 16 (2023) 5328, CC BY 4.0: tables 1 to 4 and 6.
