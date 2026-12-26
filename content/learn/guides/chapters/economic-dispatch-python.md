# Economic dispatch in Python: lambda iteration with limits and losses

Three power plants have to deliver 800 MW. How much should each make, so that it costs the least? The answer is one
number, the marginal cost $\lambda$ that all of them share. This guide finds it by formula, then with generation limits, then with
losses in the lines, checks every result with a general optimizer, and ends with the question which plants should run at all.

It only needs NumPy and SciPy:

```sh
pip install numpy scipy
```

## Equal marginal cost

The cost of each plant per hour is $C(P) = a + bP + cP^2$, with $P$ in MW. These three are a textbook example:

```python
import numpy as np

#                  a    b    c
cost = np.array([(500, 5.3, 0.004),
                 (400, 5.5, 0.006),
                 (200, 5.8, 0.009)])
a, b, c = cost.T
demand = 800

def total(P):
    return np.sum(a + b * P + c * P ** 2)
```

One MW more from a plant costs $b + 2cP$ per hour, its *marginal cost*. If two plants differ in that, move a MW from the dear one
to the cheap one and save money. So in the best dispatch all are equal to the same $\lambda$, and with $\sum P_i = P_D$ that gives

$$
P_i = \frac{\lambda - b_i}{2 c_i}, \qquad
\lambda = \frac{P_D + \sum b_i / 2c_i}{\sum 1 / 2c_i}
$$

```python
lam = (demand + np.sum(b / (2 * c))) / np.sum(1 / (2 * c))
P = (lam - b) / (2 * c)
print(f"lambda = {lam:.2f} per MWh, P = {P.round(1)} MW, cost {total(P):.2f} per hour")

equal = np.full(3, demand / 3)
print(f"a third each costs {total(equal):.2f}")
```

```text
lambda = 8.50 per MWh, P = [400. 250. 150.] MW, cost 6682.50 per hour
a third each costs 6877.78
```

## With generation limits

Real plants have a smallest and a largest output. At 975 MW the formula asks too much of the first one:

```python
#                 min  max
limits = np.array([(200, 450),
                   (150, 350),
                   (100, 225)])
demand = 975

lam = (demand + np.sum(b / (2 * c))) / np.sum(1 / (2 * c))
print(f"lambda = {lam:.3f}, P = {((lam - b) / (2 * c)).round(1)} MW")
```

```text
lambda = 9.163, P = [482.9 305.3 186.8] MW
```

By hand you fix that plant at 450 MW and share the rest again. For a program there is an easier way, *lambda iteration*. Every plant answers a
price $\lambda$ with its best output, cut off at its limits. The sum never falls when $\lambda$ rises, so bisection finds the $\lambda$ that
gives the demand:

```python
def dispatch(cost, limits, demand):
    """The marginal cost of the system and the output of every plant."""
    a, b, c = cost.T
    low, high = limits.T

    def outputs(lam):
        return np.clip((lam - b) / (2 * c), low, high)

    if not low.sum() <= demand <= high.sum():
        raise ValueError(f"these plants make {low.sum()} to {high.sum()} MW")
    below, above = (b + 2 * c * low).min(), (b + 2 * c * high).max()
    while above - below > 1e-9:
        middle = (below + above) / 2
        if outputs(middle).sum() < demand:
            below = middle
        else:
            above = middle
    return above, outputs(above)

lam, P = dispatch(cost, limits, demand)
print(f"lambda = {lam:.3f}, P = {P.round(1)} MW, cost {total(P):.2f}")
print("marginal costs:", (b + 2 * c * P).round(2))
```

```text
lambda = 9.400, P = [450. 325. 200.] MW, cost 8236.25
marginal costs: [8.9 9.4 9.4]
```

The first plant is at its limit and its marginal cost is below $\lambda$: it would like to make more. A plant at its minimum is the other way around, dearer than $\lambda$.

What does $\lambda$ mean? It is the cost of one MW more, as a second dispatch shows:

```python
print(f"976 MW costs {total(dispatch(cost, limits, 976)[1]) - total(P):.3f} more")
```

```text
976 MW costs 9.404 more
```

## Check it with an optimizer

SciPy knows nothing of marginal costs. It gets the cost, the limits and the balance, and should find the same:

```python
from scipy.optimize import minimize

check = minimize(total, x0=limits.mean(axis=1), method="SLSQP", bounds=limits, options={"ftol": 1e-12},
                 constraints={"type": "eq", "fun": lambda P: P.sum() - demand})
print(check.x.round(1), f"{check.fun:.2f}")
```

```text
[450. 325. 200.] 8236.25
```

Such an optimizer is fine for three plants. Lambda iteration is a few lines, needs no solver, and does thousands of plants at once.

## With losses

A plant far from the load loses more on the way. The classic model is a quadratic formula with *B coefficients*, here in its simple form without mixed terms:

$$
P_L = \sum_i B_i P_i^2
$$

One MW more from plant $i$ brings only $1 - 2 B_i P_i$ MW to the load. So its marginal cost counts for more, by the *penalty factor*:

$$
\frac{b_i + 2 c_i P_i}{1 - 2 B_i P_i} = \lambda
\quad\Rightarrow\quad
P_i = \frac{\lambda - b_i}{2 (c_i + \lambda B_i)}
$$

Only the best answer to $\lambda$ changes, and the balance now has the losses in it. The example is another classic, with 150 MW of demand:

```python
from scipy.optimize import brentq

#                         a    b    c      min max  B in 1/MW
a, b, c, low, high, B = np.array([(200, 7.0, 0.008, 10, 85, 0.000218),
                                  (180, 6.3, 0.009, 10, 80, 0.000228),
                                  (140, 6.8, 0.007, 10, 70, 0.000179)]).T
demand = 150

def outputs(lam):
    return np.clip((lam - b) / (2 * (c + lam * B)), low, high)

def surplus(lam):
    P = outputs(lam)
    return P.sum() - np.sum(B * P ** 2) - demand

lam = brentq(surplus, 5, 20)
P = outputs(lam)
print(f"lambda = {lam:.4f}, P = {P.round(2)} MW, losses {np.sum(B * P ** 2):.2f} MW, cost {total(P):.2f}")
print("marginal costs: ", (b + 2 * c * P).round(4))
print("penalty factors:", (1 / (1 - 2 * B * P)).round(4))
```

```text
lambda = 7.6789, P = [35.09 64.13 52.48] MW, losses 1.70 MW, cost 1592.65
marginal costs:  [7.5615 7.4544 7.5347]
penalty factors: [1.0155 1.0301 1.0191]
```

The marginal costs are not equal any more. Times the penalty factors they are. What does it save to look at the losses? Share the same total without them:

```python
losses = 0.0
for _ in range(20):            # the losses are only noticed as a demand that is higher
    share = dispatch(np.array([a, b, c]).T, np.array([low, high]).T, demand + losses)[1]
    losses = np.sum(B * share ** 2)
print(f"P = {share.round(2)} MW, cost {total(share):.2f}: {total(share) - total(P):.2f} more per hour")
```

```text
P = [32.52 67.79 51.45] MW, cost 1592.87: 0.22 more per hour
```

Very little here, because the three plants have nearly the same losses. It matters if one is much farther away. B coefficients also hold for one state of the
network only; a power flow gives the real losses of every other state.

## Which plants should run?

Until now all plants were on. But $a$ is paid as soon as a plant runs, also at its minimum. At a low demand it can be cheaper to
leave one off. With the three plants of the start there are only seven combinations, so try them all:

```python
from itertools import combinations

def best_combination(demand):
    options = []
    for size in (1, 2, 3):
        for on in map(list, combinations(range(3), size)):
            low, high = limits[on].sum(axis=0)
            if low <= demand <= high:
                P = np.zeros(3)
                P[on] = dispatch(cost[on], limits[on], demand)[1]
                a, b, c = cost[on].T
                options.append((np.sum(a + b * P[on] + c * P[on] ** 2), P))
    return min(options, key=lambda option: option[0])

for demand in (150, 300, 400, 500, 600, 700, 800, 975):
    hourly, P = best_combination(demand)
    print(f"{demand:>3} MW: {hourly:5.0f} per hour, {hourly / demand:.2f} per MWh, P = {P.round(0)}")
```

```text
150 MW:  1273 per hour, 8.48 per MWh, P = [  0.   0. 150.]
300 MW:  2450 per hour, 8.17 per MWh, P = [300.   0.   0.]
400 MW:  3260 per hour, 8.15 per MWh, P = [400.   0.   0.]
500 MW:  4114 per hour, 8.23 per MWh, P = [365.   0. 135.]
600 MW:  4964 per hour, 8.27 per MWh, P = [435.   0. 165.]
700 MW:  5841 per hour, 8.34 per MWh, P = [430. 270.   0.]
800 MW:  6683 per hour, 8.35 per MWh, P = [400. 250. 150.]
975 MW:  8236 per hour, 8.45 per MWh, P = [450. 325. 200.]
```

At 600 MW the cheapest partner of plant 1 is plant 3, at 700 MW it is plant 2, and only from there on all three pay off. That is *unit commitment* for one hour. Over a day it becomes hard, because starting a plant costs money and takes time, and the number of
combinations explodes: 10 plants and 24 hours have $2^{240}$. Programs solve it as a mixed-integer problem: [Unit commitment in Python](/learn/guides/unit-commitment-python) does exactly that, in a second.

## What to look out for

- **Units.** $b$ is per MWh and $c$ per MW²h. If B coefficients are in per unit, divide them by the base power to get 1/MW.
- **A falling marginal cost.** With $c < 0$, or with valve points, equal marginal cost can be a maximum instead of a minimum.
- **Straight cost lines.** With $c = 0$ a plant jumps from minimum to maximum at $\lambda = b$. That is the *merit order* of an electricity market. The formula divides by zero; sort by $b$ instead.
- **The network.** A line that is full can forbid this dispatch. Then every bus gets its own price: [DC optimal power flow in Python](/learn/guides/dc-opf-python).

::tool[Move the demand and see which plant follows, with every step by hand]{href="/engineer/economic-dispatch"}
