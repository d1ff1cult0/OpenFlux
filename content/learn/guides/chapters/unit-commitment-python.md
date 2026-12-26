# Unit commitment in Python: which power plants run, and when?

Ten power plants, 24 hours, and a load that goes from 700 to 1500 MW and back. A plant that is off costs nothing, but starting it costs money, and once it runs it has to stay on
for hours. Which plants run in which hour? This is the test case on which dozens of papers have tried genetic algorithms, particle swarms and fireflies. The mixed-integer solver in SciPy finds the best schedule in about
a second, and proves that no other is cheaper by more than 20 cents.

![The best schedule of the ten plants. Plants 1 and 2 run all day. Plants 3, 4 and 5 start in the morning and stop in the evening. Plants 6 and 7 run twice, around noon and in the evening, and plants 8, 9 and 10 only for one to four hours at a time.](unit-commitment-10.svg "The cheapest schedule of the ten plants, computed with the code of this guide. The darker a cell, the closer the plant is to its maximum.")

It needs NumPy and SciPy 1.9 or later:

```sh
pip install numpy scipy
```

## The plants

The data are those of Kazarlis, Bakirtzis and Petridis (1996). A plant that runs at $P$ MW costs $a + bP + cP^2$ dollars per hour:

```python
import numpy as np

load = np.array([700, 750, 850, 950, 1000, 1100, 1150, 1200, 1300, 1400, 1450, 1500,
                 1400, 1300, 1200, 1050, 1000, 1100, 1200, 1400, 1300, 1100, 900, 800])

#          max  min     a      b        c  least   hot  wait  before
plants = [(455, 150, 1000, 16.19, 0.00048,     8, 4500,    5,      8),
          (455, 150,  970, 17.26, 0.00031,     8, 5000,    5,      8),
          (130,  20,  700, 16.60, 0.00200,     5,  550,    4,     -5),
          (130,  20,  680, 16.50, 0.00211,     5,  560,    4,     -5),
          (162,  25,  450, 19.70, 0.00398,     6,  900,    4,     -6),
          ( 80,  20,  370, 22.26, 0.00712,     3,  170,    2,     -3),
          ( 85,  25,  480, 27.74, 0.00079,     3,  260,    2,     -3),
          ( 55,  10,  660, 25.92, 0.00413,     1,   30,    0,     -1),
          ( 55,  10,  665, 27.27, 0.00222,     1,   30,    0,     -1),
          ( 55,  10,  670, 27.79, 0.00173,     1,   30,    0,     -1)]
high, low, a, b, c, least, hot, wait, before = np.array(plants).T
```

- `least`: a plant that starts stays on for at least so many hours, and one that stops stays off as long.
- `hot`: the cost of a start. If the plant has been off for more than `least + wait` hours it is cold, and a start costs twice as much.
- `before`: how long it has been on (or off, if negative) when the day begins.
- **Reserve**: in every hour the plants that run must together be able to make 10 % more than the load.

If you know which plants run, the rest is [economic dispatch](/learn/guides/economic-dispatch-python): all plants that are not at a limit get the same marginal cost, the price.

```python
def dispatch(on, demand):
    """The output of every plant and the marginal cost, for the plants that run."""
    below, above = 0.0, 100.0
    for _ in range(60):
        price = (below + above) / 2
        P = np.where(on, np.clip((price - b) / (2 * c), low, high), 0)
        below, above = (price, above) if P.sum() < demand else (below, price)
    return P, price

def fuel(on, demand):
    P, _ = dispatch(on, demand)
    return np.sum(on * (a + b * P + c * P ** 2))
```

## Every hour for itself

With ten plants there are only 1,023 combinations in one hour. Try them all, take the cheapest, and do that 24 times:

```python
from itertools import product

combinations = np.array(list(product([False, True], repeat=10)))
hourly = []
for demand in load:
    possible = [on for on in combinations if on @ high >= 1.1 * demand and on @ low <= demand]
    hourly.append(min(possible, key=lambda on: fuel(on, demand)))
hourly = np.array(hourly).T              # a row per plant, a column per hour
```

This function goes through a schedule hour by hour, as an operator would. It adds up the starts, and notes where a rule is broken:

```python
def check(schedule, load):
    """Cost of the fuel, cost of the starts, and the rules that are broken."""
    starts, broken = 0, []
    for g, row in enumerate(schedule):
        state = before[g]                # hours on, or minus the hours off
        for t, on in enumerate(row):
            if on == (state > 0):
                state += 1 if on else -1
                continue
            if abs(state) < least[g]:
                broken.append(f"plant {g + 1} {'starts' if on else 'stops'} in hour {t + 1} after {abs(state):.0f} h")
            if on:
                starts += hot[g] * (1 if -state <= least[g] + wait[g] else 2)
            state = 1 if on else -1
    broken += [f"reserve in hour {t + 1}" for t in range(len(load)) if schedule[:, t] @ high < 1.1 * load[t] - 1e-6]
    return sum(fuel(on, demand) for on, demand in zip(schedule.T, load)), starts, broken

cost, starts, broken = check(hourly, load)
print(f"fuel {cost:.0f} + starts {starts:.0f} = {cost + starts:.0f} dollars, {len(broken)} rules broken, for example: {broken[0]}")
```

```text
fuel 557849 + starts 6780 = 564629 dollars, 13 rules broken, for example: plant 3 starts in hour 19 after 3 h
```

The fuel is as cheap as it can be, but the schedule is not allowed. The hours are tied together by the starts and the minimum times, so they have to be decided together.
There are $2^{240}$ schedules for a day, so trying them all is out of the question.

## As a mixed-integer program

For every plant $g$ and hour $t$ there are four yes-or-no variables: it is on ($u$), it starts ($s$), it stops ($z$), and the start is a hot one ($h$). Then there is the output $P$ and the cost of the fuel $F$. The rules become inequalities:

$$
\begin{aligned}
u_t - u_{t-1} &= s_t - z_t && \text{on and off change by a start or a stop} \\
P^{\min} u_t \le P_t &\le P^{\max} u_t && \text{limits, and zero when off} \\
\sum_{k=t-m+1}^{t} s_k &\le u_t && \text{started in the last } m \text{ hours: still on} \\
\sum_{k=t-m+1}^{t} z_k &\le 1 - u_t && \text{stopped in the last } m \text{ hours: still off} \\
h_t &\le \sum_{k=t-m-w}^{t-1} z_k && \text{hot only if it stopped recently}
\end{aligned}
$$

The cost is a parabola and the solver only takes straight lines. The parabola lies above each of its tangents, so $F$ has to be above 20 of them. The tangent at $x$ is $(b + 2cx)\,P + (a - cx^2)\,u$: with $u$ in the last term, a plant that is off costs nothing.

```python
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import csr_array

def commit(load, reserve=0.10, starts=True, times=True, count=1, whole=True, gap=0):
    """The cheapest schedule: result of the solver, and an array (variable, plant, hour). `count` plants of each kind."""
    G, T = len(plants), len(load)
    on, start, stop, warm, output, cost = np.arange(6 * G * T).reshape(6, G, T)
    rows, lower, upper = [], [], []

    def rule(terms, least_value, most):
        rows.append(terms)
        lower.append(least_value)
        upper.append(most)

    for t in range(T):
        rule([(i, 1) for i in output[:, t]], load[t], load[t])
        rule(list(zip(on[:, t], high)), (1 + reserve) * load[t], np.inf)
        for g in range(G):
            u, s, z, h, P, F = on[g, t], start[g, t], stop[g, t], warm[g, t], output[g, t], cost[g, t]
            rule([(P, 1), (u, -high[g])], -np.inf, 0)
            rule([(P, 1), (u, -low[g])], 0, np.inf)
            for x in np.linspace(low[g], high[g], 20):
                rule([(F, 1), (P, -(b[g] + 2 * c[g] * x)), (u, -(a[g] - c[g] * x ** 2))], 0, np.inf)

            initially = count * (before[g] > 0)
            if t == 0:
                rule([(u, 1), (s, -1), (z, 1)], initially, initially)
            else:
                rule([(u, 1), (on[g, t - 1], -1), (s, -1), (z, 1)], 0, 0)
            m = int(least[g]) if times else 1
            recent = range(max(0, t - m + 1), t + 1)
            rule([(start[g, k], 1) for k in recent] + [(u, -1)], -np.inf, 0)
            rule([(stop[g, k], 1) for k in recent] + [(u, 1)], -np.inf, count)

            oldest = t - int(least[g] + wait[g])     # a stop before this hour is too long ago
            rule([(h, 1), (s, -1)], -np.inf, 0)
            rule([(h, 1)] + [(stop[g, k], -1) for k in range(max(0, oldest), t)],
                 -np.inf, count * (oldest <= before[g] < 0))

    terms = np.array([(i, j, value) for i, row in enumerate(rows) for j, value in row])
    A = csr_array((terms[:, 2], (terms[:, 0].astype(int), terms[:, 1].astype(int))), shape=(len(rows), 6 * G * T))
    price = np.zeros(6 * G * T)
    price[cost] = 1
    if starts:
        price[start], price[warm] = 2 * hot[:, None], -hot[:, None]      # cold, and what a hot start saves
    top, integer = np.full(6 * G * T, np.inf), np.zeros(6 * G * T)
    top[:4 * G * T], integer[:4 * G * T] = count, whole
    result = milp(price, integrality=integer, bounds=Bounds(0, top),
                  constraints=LinearConstraint(A, lower, upper), options={"mip_rel_gap": gap})
    return result, result.x.reshape(6, G, T)

result, x = commit(load)
schedule = x[0] > 0.5
cost, starts, broken = check(schedule, load)
print(f"at least {result.mip_dual_bound:.1f} dollars")
print(f"schedule: fuel {cost:.1f} + starts {starts:.0f} = {cost + starts:.1f} dollars, {len(broken)} rules broken")
for g, row in enumerate(schedule):
    print(f"plant {g + 1:2}  " + "".join("#" if on else "." for on in row))
```

```text
at least 563937.5 dollars
schedule: fuel 559847.7 + starts 4090 = 563937.7 dollars, 0 rules broken
plant  1  ########################
plant  2  ########################
plant  3  .....################...
plant  4  ....#################...
plant  5  ..####################..
plant  6  ........######.....####.
plant  7  ........######.....###..
plant  8  .........####......#....
plant  9  ..........##............
plant 10  ...........#............
```

## How sure is that?

There are two numbers, and they come from different sides:

- **From below.** Tangents make the fuel a little too cheap, so the optimum of this model is *lower* than that of the real problem. No schedule costs less than 563,937.5 dollars.
- **From above.** `check` knows nothing of the model. It walks through the schedule with the real parabolas and finds 563,937.7.

Between the two there is room for 20 cents. A genetic algorithm or a particle swarm only gives a number from above, and cannot know how far it is from the best one.
A [2020 paper](http://ijeei.org/docs-14455679875fe84146c2de0.pdf) lists the results of more than thirty methods. They go from 563,937 to 566,404, and several stop at 563,977 or 563,978: a schedule that is 40 dollars worse and hard to get away from.

A lower bound also finds mistakes. In the comparison table of [another paper](https://www.frontiersin.org/journals/energy-research/articles/10.3389/fenrg.2022.1005577/full) one method is listed with 563,027 dollars. That is below the bound, so with these data and these rules it is not possible: a rule was broken, the data differ, or the number was copied wrongly.
If your own result is below 563,937, look at the reserve, the state before the first hour and the cold starts first.

## What does each rule cost?

```python
print(f"{'all rules':22}{result.fun:10.0f}")
for name, changes in {"no reserve": {"reserve": 0}, "no minimum times": {"times": False},
                      "free starts": {"starts": False}, "fractions of plants": {"whole": False}}.items():
    other, _ = commit(load, **changes)
    print(f"{name:22}{other.fun:10.0f}  {other.fun - result.fun:+8.0f}")
```

```text
all rules                 563938
no reserve                550835    -13103
no minimum times          562749     -1188
free starts               559848     -4090
fractions of plants       559406     -4532
```

The reserve is by far the most expensive rule. In many hours a plant only runs, at its minimum, to be there if another one fails. The last line lets half a plant run. That is an ordinary linear program, and it is the bound with which the solver starts its search. The tighter it is, the faster the search, and this one is less than 1 % away.

## The price does not pay for the starts

In a market every plant gets the price, the marginal cost of the last MW. Is that enough to live from?

```python
P, prices = zip(*[dispatch(on, demand) for on, demand in zip(schedule.T, load)])
P, prices = np.array(P).T, np.array(prices)
print("price, dollars per MWh:", prices.round(1))
started = x[1].round() * 2 * hot[:, None] - x[3].round() * hot[:, None]
profit = (P * prices - schedule * (a[:, None] + b[:, None] * P + c[:, None] * P ** 2) - started).sum(axis=1)
print("profit per plant:", profit.round(0).astype(int))
print(f"plants with a loss: {(profit < 0).sum()}, together {-profit[profit < 0].sum():.0f} dollars")
```

```text
price, dollars per MWh: [17.4 17.4 17.5 20.  17.5 17.5 17.5 19.9 20.4 22.7 23.3 26.3 22.7 20.4
 19.9 17.5 17.4 17.5 19.9 22.7 20.4 20.9 17.5 17.5]
profit per plant: [11480  1414 -4980 -4528 -7521 -4123 -6352 -3536 -1440  -745]
plants with a loss: 8, together 33225 dollars
```

Eight of the ten plants lose money in the cheapest schedule there is. The price covers the fuel of the last MW, but not the cost $a$ of every hour that a plant is on, nor its start. And the plants that run at their minimum for the reserve are more expensive than the price.
So markets with central dispatch, as in the United States, pay such plants the difference, the *uplift* or *make-whole payment*. On European exchanges the plants offer blocks of hours, or put the starts in their price.

## A hundred plants

Larger test cases are made by taking every plant and the load ten times. A hundred separate plants would be hard for the solver, because identical plants can be swapped without any difference. So count them instead: $u$ is then the *number* of plants of a kind that run, from 0 to 10, and no rule has to change.

```python
for count in (2, 10):
    larger, _ = commit(count * load, count=count)
    print(f"{10 * count:3} plants: at least {larger.mip_dual_bound:.0f} dollars")
```

```text
 20 plants: at least 1123297 dollars
100 plants: at least 5597769 dollars
```

On a desktop computer (i5-8400) the hundred plants take about 15 seconds. The best of the genetic and swarm methods in the 2020 table has 5,605,748 dollars, about 8,000 more.
Counting is exact for all rules but one: which plant stopped recently, and so has a hot start, is no longer known. That makes the number a lower bound. Give the starts to separate plants, those that stopped last first, and the schedules cost 1,123,297 dollars for 20 plants and 5,598,110 for 100. That is within 0.01 % of the bound.

For 20 plants, three methods in that table have 1,123,297 as well. The paper itself has a schedule of 1,122,983, below the bound. The schedule itself keeps to all rules. But in every hour in which the two 80 MW plants run, the cost that is printed beside it is too low by 1 dollar for each MWh that they make, as if $b$ were 21.26 instead of 22.26. With 22.26 the schedule costs about 1,123,600.

## What to look out for

- **Say what a stopped plant did before.** Without `before` the first hours are too cheap, and results cannot be compared.
- **`mip_rel_gap`.** Solvers stop when they are close enough. The default of HiGHS is 0.01 %, here 56 dollars. This guide sets it to 0 for the comparison. For real work 0.1 % is usually plenty, as the load of tomorrow is not known that well.
- **Ramps.** Real plants cannot go from minimum to maximum in an hour. That is one more pair of rules, $P_t - P_{t-1} \le R$. With ramps, counting identical plants is no longer exact.
- **The network.** One balance per hour means that every line is strong enough. With line limits it becomes *security-constrained* unit commitment. The rule per line is in [DC optimal power flow in Python](/learn/guides/dc-opf-python), with the factors from [PTDF and LODF matrices](/learn/guides/ptdf-lodf-python).

To play with the dispatch in one hour, without code:

::tool[Move the demand and see which plant follows]{href="/engineer/economic-dispatch"}
