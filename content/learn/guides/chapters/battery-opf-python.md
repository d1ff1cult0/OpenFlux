# Battery storage in optimal power flow, in Python: where in the grid is it worth most?

A battery makes money from the difference between cheap and expensive hours. In a grid with a full line that difference is not the same everywhere. This guide puts the same battery
at each of the five buses of a small network and calculates what a day then costs. At one bus it saves forty times as much as at another. It also compares the battery with a slightly
stronger line, and the line wins.

It is an optimal power flow over 24 hours, a linear program for SciPy:

```sh
pip install numpy scipy
```

## A network and a day

The network is the PJM 5-bus system of the guide on [DC optimal power flow](/learn/guides/dc-opf-python), which explains the case with one hour. There is a cheap plant at bus 5, and line 4-5 can take no more
than 240 MW of it. For the day we take the shape of the load in the [ten-unit test case](/learn/guides/unit-commitment-python), with a peak of 1,000 MW:

```python
import numpy as np
from scipy import sparse
from scipy.optimize import linprog

#                  from to  x       limit in MW
lines = np.array([(1, 2, 0.0281, 400),
                  (1, 4, 0.0304, np.inf),
                  (1, 5, 0.0064, np.inf),
                  (2, 3, 0.0108, np.inf),
                  (3, 4, 0.0297, np.inf),
                  (4, 5, 0.0297, 240)])
#                  bus cost  largest output
units = np.array([(1, 14, 40), (1, 15, 170), (3, 30, 520), (4, 40, 200), (5, 10, 600)])
at, cost, largest = units[:, 0].astype(int) - 1, units[:, 1], units[:, 2]

shape = np.array([700, 750, 850, 950, 1000, 1100, 1150, 1200, 1300, 1400, 1450, 1500,
                  1400, 1300, 1200, 1050, 1000, 1100, 1200, 1400, 1300, 1100, 900, 800]) / 1500
demand = 1000 * np.outer(shape, [0, 0.3, 0.3, 0.4, 0])       # a row per hour, a column per bus

def ptdf(start, end, b, n):
    """Flow on every line per MW that enters at a bus and leaves at the first bus."""
    A = np.zeros((len(b), n))
    A[np.arange(len(b)), start] = 1
    A[np.arange(len(b)), end] = -1
    flows = b[:, None] * A
    H = np.zeros((len(b), n))
    H[:, 1:] = flows[:, 1:] @ np.linalg.inv((A.T @ flows)[1:, 1:])
    return H

H = ptdf(lines[:, 0].astype(int) - 1, lines[:, 1].astype(int) - 1, 1 / lines[:, 2], 5)
```

## The program

Without a battery the hours have nothing to do with each other: that is 24 small programs. The battery ties them together, because what it sells in the evening was bought before. For every hour $t$ there are three more variables: the
charging power $c_t$, the discharging power $d_t$ and the energy $e_t$ in the battery. With a round-trip efficiency $\eta$:

$$
e_t = e_{t-1} + \sqrt{\eta}\,c_t - \frac{d_t}{\sqrt{\eta}}, \qquad 0 \le e_t \le E
$$

At its bus the battery is a load of $c_t$ and a generator of $d_t$. `sparse.kron` repeats the block of one hour 24 times:

```python
def day_opf(bus=1, power=0, hours=4, limit=lines[:, 3], efficiency=0.9):
    """The cheapest day, with a battery of `power` MW and `hours` hours at a bus."""
    T, n = len(demand), len(units)
    kept = np.isfinite(limit)
    G, limit, one_way = H[kept], np.tile(limit[kept], T), np.sqrt(efficiency)
    here = G[:, [bus - 1]]
    each = sparse.identity(T)
    before = sparse.csr_matrix(np.roll(np.eye(T), -1, axis=1))    # the hour before; before the first comes the last

    # The variables: output of the units, charging, discharging, stored energy.
    flow = sparse.hstack([sparse.kron(each, G[:, at]), sparse.kron(each, -here), sparse.kron(each, here), sparse.csr_matrix((len(limit), T))])
    balance = sparse.hstack([sparse.kron(each, np.ones((1, n))), -each, each, 0 * each])
    storage = sparse.hstack([sparse.csr_matrix((T, T * n)), -one_way * each, each / one_way, each - before])
    base = (demand @ G.T).ravel()                                 # what the loads do to the flows

    r = linprog(np.r_[np.tile(cost, T), np.zeros(3 * T)],
                A_ub=sparse.vstack([flow, -flow]), b_ub=np.r_[limit + base, limit - base],
                A_eq=sparse.vstack([balance, storage]), b_eq=np.r_[demand.sum(axis=1), np.zeros(T)],
                bounds=[(0, m) for m in np.tile(largest, T)] + [(0, power)] * (2 * T) + [(0, power * hours)] * T)
    if r.status != 0:
        raise ValueError(r.message)
    shadow = np.subtract(*np.split(r.ineqlin.marginals, 2)).reshape(T, -1)
    price = r.eqlin.marginals[:T, None] + shadow @ G              # a row per hour, a column per bus
    charge, discharge, stored = r.x[T * n:].reshape(3, T)
    return r.fun, price, discharge - charge, stored

without, price, *_ = day_opf()
print(f"the day costs {without:,.0f}")
print("hour   ", *(f"{h:3}" for h in range(24)))
for bus in (4, 5):
    print(f"bus {bus}  ", *(f"{p:3.0f}" for p in price[:, bus - 1]))
```

```text
the day costs 242,421
hour      0   1   2   3   4   5   6   7   8   9  10  11  12  13  14  15  16  17  18  19  20  21  22  23
bus 4    10  10  10  14  15  40  40  40  40  40  40  40  40  40  40  31  15  40  40  40  40  40  10  10
bus 5    10  10  10  14  15  10  10  10  10  10  10  10  10  10  10  10  15  10  10  10  10  10  10  10
```

At night the load is low, line 4-5 has room, and the price is the same everywhere. From 5 h it is full. Then a MWh costs 40 at bus 4, and at bus 5, behind the line, it stays 10.

The battery has to end the day as full as it began: in `before`, the hour before the first is the last. Without that condition the program would empty it for nothing.

## The same battery at every bus

```python
print("  MW   " + "".join(f"  bus {bus} " for bus in range(1, 6)))
for power in (1, 50, 100, 200):
    saved = [without - day_opf(bus, power)[0] for bus in range(1, 6)]
    print(f"{power:4}   " + "".join(f"{s:7,.0f} " for s in saved))
```

```text
  MW     bus 1   bus 2   bus 3   bus 4   bus 5 
   1        22      68      85     134      11 
  50     1,031   3,052   3,776   5,710     276 
 100     1,782   5,614   7,003  10,801     276 
 200     2,165   9,555  12,316  14,635     276 
```

![What a battery of four hours saves per day against its power, up to 200 MW, for each of the five buses. Bus 4 is highest and flattens above 100 MW, then buses 3, 2 and 1. At bus 5 the saving stays near zero.](battery-opf-5bus.svg "What a battery of four hours saves per day at each bus. Computed with the code of this guide.")

100 MW and 400 MWh at bus 4 save 10,801 on a day that costs 242,421. At bus 5 the same battery saves 276. There the cheap plant is next door: energy costs 10 in nearly every hour, and there is nothing to
gain by keeping it. At bus 4 the battery fills up at night, when the line has room, and gives the energy back when the line is full. So it does the work of a line that carries more by day.

The first MW is worth the most: 134 per day at bus 4, against 73 for each of 200. That has two causes. The night has only so many cheap hours with room on the line, and the battery changes the prices from which it lives.

## What the owner earns

The owner of the battery is paid the price at the bus, with the battery in the network:

```python
for power in (1, 100, 200):
    total, after, output, stored = day_opf(4, power)
    print(f"{power:4} MW: saves {without - total:6,.0f}, earns {output @ after[:, 3]:6,.0f}, "
          f"and would have earned {output @ price[:, 3]:6,.0f} at the old prices")
```

```text
   1 MW: saves    134, earns    134, and would have earned    134 at the old prices
 100 MW: saves 10,801, earns  9,833, and would have earned 11,786 at the old prices
 200 MW: saves 14,635, earns      0, and would have earned 21,350 at the old prices
```

A battery of 1 MW changes no price, so the three are equal. One of 100 MW raises the price in the hours in which it charges. A study that takes the prices as given, as in
[the guide on day-ahead prices](/learn/guides/day-ahead-prices-python), promises the owner a fifth too much.

The battery of 200 MW saves the most and earns nothing. It is larger than the network can use: it never needs its full power, nor all of its storage. One MW more or less would change nothing, so its
shadow price is zero, and in a linear program that is also its income. What is left of the price difference between night and day only pays for the energy lost in the battery.

:::note[Two questions, two numbers]
What the owner earns is not what the network saves. Look at the savings to decide whether a battery is useful, and at the earnings to decide whether someone will build it.
:::

## Or a stronger line?

The battery at bus 4 helps because line 4-5 is full. What if that line could carry a little more?

```python
for more in (10, 20, 40, 60):
    limit = lines[:, 3] + [0, 0, 0, 0, 0, more]
    print(f"{more:3} MW more on line 4-5 saves {without - day_opf(limit=limit)[0]:6,.0f}")
```

```text
 10 MW more on line 4-5 saves  9,394
 20 MW more on line 4-5 saves 17,434
 40 MW more on line 4-5 saves 28,950
 60 MW more on line 4-5 saves 29,207
```

Nearly as much as the battery of 100 MW comes from 10 MW on the line, and 20 MW beat it easily. One MW more on the line lets the plant at bus 5 replace one and a half MW of dearer ones, in each of the 16 hours in which the line is full. So before you calculate
with a battery, find out what a higher limit would bring: a [better line rating](/learn/guides/line-rating-ka-mva), another conductor, or [other switching](/learn/guides/redispatch-python). Batteries win where a line is full for a few hours, and not from morning to night.

## How many hours?

```python
for hours in (1, 2, 4, 6, 8):
    print(f"100 MW, {hours} h: {without - day_opf(4, 100, hours)[0]:7,.0f}")
```

```text
100 MW, 1 h:   3,084
100 MW, 2 h:   5,819
100 MW, 4 h:  10,801
100 MW, 6 h:  12,303
100 MW, 8 h:  12,303
```

The seventh and eighth hour add nothing: at 100 MW, the cheap hours do not hold more energy than fits in six.

## Check it with PyPSA

[PyPSA](https://pypsa.org) builds the same program from components. It makes its own matrices, from the reactances and not from a PTDF matrix, so an error in ours would show:

```sh
pip install pypsa
```

```python
import logging
import pypsa

logging.disable(logging.WARNING)

def in_pypsa(bus, power, hours=4, efficiency=0.9):
    n = pypsa.Network()
    n.set_snapshots(range(24))
    for i in range(5):
        n.add("Bus", str(i + 1), v_nom=1)
        n.add("Load", f"load {i + 1}", bus=str(i + 1), p_set=demand[:, i])
    for k, (a, b, x, limit) in enumerate(lines):
        n.add("Line", str(k), bus0=f"{a:.0f}", bus1=f"{b:.0f}", x=x, s_nom=min(limit, 1e5))
    for k, (b, c, most) in enumerate(units):
        n.add("Generator", str(k), bus=f"{b:.0f}", marginal_cost=c, p_nom=most)
    n.add("StorageUnit", "battery", bus=str(bus), p_nom=power, max_hours=hours, cyclic_state_of_charge=True,
          efficiency_store=efficiency**0.5, efficiency_dispatch=efficiency**0.5)
    n.optimize(solver_name="highs", log_to_console=False)
    return n.objective, n.buses_t.marginal_price.to_numpy()

for bus in range(1, 6):
    ours, theirs = day_opf(bus, 100), in_pypsa(bus, 100)
    print(f"bus {bus}: {ours[0]:.2f} and {theirs[0]:.2f}, prices at most {abs(ours[1] - theirs[1]).max():.4f} apart")
```

```text
bus 1: 240638.71 and 240638.71, prices at most 0.0000 apart
bus 2: 236806.89 and 236806.89, prices at most 0.0000 apart
bus 3: 235417.69 and 235417.69, prices at most 0.0000 apart
bus 4: 231619.41 and 231619.41, prices at most 0.0000 apart
bus 5: 242144.95 and 242144.95, prices at most 0.0000 apart
```

For a real study, use PyPSA from the start. Writing it yourself once shows what the program knows, and what it does not.

## What to look out for

- **One day, known in advance.** The program sees all 24 hours at once. A real battery does not know the prices of the afternoon in the morning.
- **Charging and discharging at once.** Nothing forbids it here. It never pays while prices are above zero, because energy is lost. With prices below zero it can, and then the model needs a yes-or-no variable per hour.
- **The battery is free.** Neither its price nor its wear is in the cost. For wear, add a cost per MWh to the zeros of the discharging power in the first argument of `linprog`.
- **Only full lines, no voltage or losses.** This is the linear power flow. Check the hours that matter with an [AC power flow](/learn/guides/dc-opf-python#does-the-ac-network-agree).
- **No outages.** With [N-1 limits](/learn/guides/n-1-python), lines count as full much earlier. A battery that can act within minutes after an outage can then be worth more than here.
- **The numbers are of a test network.** They show how the place matters, not what a battery is worth in your country.

## Exercises

1. **Efficiency.** What does the battery of 100 MW at bus 4 save with a round-trip efficiency of 80 %, and with 100 %?
2. **Both.** Give line 4-5 another 20 MW. What does the battery at bus 4 still add?
3. **Two hours or two batteries.** Is it better to have 100 MW for 2 h or 50 MW for 4 h at bus 4?

The answers: (1) 9,343 and 12,134, against 10,801 with 90 %. (2) 13,077, so *more* than without the stronger line: at night the line then brings more cheap energy to charge with. (3) 100 MW for 2 h: 5,819 against 5,710, for the same 200 MWh.

## Next

- The program of one hour, its prices and the congestion rent: [DC optimal power flow](/learn/guides/dc-opf-python).
- A battery on real prices, for a year: [day-ahead prices in Python](/learn/guides/day-ahead-prices-python).
- What a full line costs when the market did not know about it: [redispatch](/learn/guides/redispatch-python).

::tool[See how a full line splits the price]{href="/engineer/locational-prices"}
