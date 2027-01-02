# Day-ahead electricity prices in Python, without an API key

Many sources of electricity prices ask for an account and a token first. The [API of this website](/engineer/api) does not:
one call of pandas gets a year of day-ahead prices for a bidding zone. This guide takes Belgium from December
2025 to November 2026, looks at the months, the hours of the day and the prices below zero, and then calculates
what a battery could at most have earned with them.

```sh
pip install pandas scipy
```

## Download a year

```python
import pandas as pd

url = "https://openflux.eu/api/v1/prices/day-ahead?zone=BE&start=2025-11-30&end=2026-11-30&format=csv"
table = pd.read_csv(url, comment="#", index_col="timestamp_utc", parse_dates=True,
                    storage_options={"User-Agent": "pandas"})
price = table["BE"].tz_convert("Europe/Brussels").loc["2025-12-01":"2026-11-30"]

print(price.head(3))
print(f"{len(price)} quarter-hours, {price.isna().sum()} missing, mean {price.mean():.1f} EUR/MWh")
print(f"lowest  {price.min():8.2f} on {price.idxmin():%d %B %H:%M}")
print(f"highest {price.max():8.2f} on {price.idxmax():%d %B %H:%M}")
```

```text
timestamp_utc
2025-12-01 00:00:00+01:00    90.43
2025-12-01 00:15:00+01:00    90.00
2025-12-01 00:30:00+01:00    84.35
Name: BE, dtype: float64
35040 quarter-hours, 0 missing, mean 121.4 EUR/MWh
lowest   -499.29 on 01 May 13:30
highest  1038.25 on 24 June 20:45
```

- **The user agent.** Cloudflare, in front of this website, refuses the name that Python gives itself by default with an
  error 403, so the request needs another name.
- **Time zone.** The API counts in UTC, also for `start` and `end`. A Belgian day starts one or two hours before
  midnight UTC, so the code asks for one day more and cuts the year out after the conversion.
- **Resolution.** The European day-ahead market went from hours to quarter-hours for deliveries from 1 October 2025. A
  request that contains older days comes back in hours. The first comment line of the file says which one you have.
- **Length.** One request covers at most 366 days. Save the table with `table.to_csv("prices.csv")` when you work on
  it for longer.
- **Source.** The lines that start with `#` also give the source and licence. For these prices that is *Bundesnetzagentur |
  SMARD.de, via Energy-Charts.info (CC BY 4.0)*. Put it next to every figure you publish.

## Month by month

```python
day = price.groupby(price.index.date)
spread = day.max() - day.min()
spread.index = pd.to_datetime(spread.index)

months = pd.DataFrame({
    "mean": price.groupby(price.index.month).mean(),
    "daily spread": spread.groupby(spread.index.month).mean(),
    "hours below 0": (price < 0).groupby(price.index.month).sum() / 4,
})
print(months.loc[[12, *range(1, 12)]].round(1).to_string())
print(f"{(price < 0).sum() / 4} hours below zero in the year")
```

```text
     mean  daily spread  hours below 0
12   85.4          65.5            0.0
1   108.5          78.1            0.0
2    85.1          76.1            1.8
3    92.6         177.4           15.0
4    78.9         211.7          106.0
5    91.8         194.2           56.2
6   112.1         251.1           39.2
7   109.2         171.8           42.5
8   129.3         184.7           29.5
9   156.4         226.6           13.5
10  174.2         179.2            7.8
11  232.9         148.1            0.0
311.5 hours below zero in the year
```

The daily spread is the highest minus the lowest quarter-hour of a day. The mean and the spread do not move
together: April has the lowest mean of the year, and a spread more than three times that of December.

## The shape of a day

```python
names = {1: "Jan-Mar", 2: "Apr-Jun", 3: "Jul-Sep", 4: "Oct-Dec"}
shape = price.groupby([price.index.hour, price.index.quarter.map(names)]).mean().unstack()[list(names.values())]
print(shape.iloc[::3].round(0).astype(int).rename_axis(index="hour", columns=None).to_string())

below = price[price < 0]
print(f"{((below.index.hour >= 10) & (below.index.hour < 17)).mean():.0%} of the time below zero is between 10:00 and 17:00")
```

```text
      Jan-Mar  Apr-Jun  Jul-Sep  Oct-Dec
hour                                    
0          88      115      158      145
3          79      102      137      130
6          97      117      159      154
9         103       87      124      182
12         72       24       59      142
15         85       28       60      163
18        137      113      161      214
21        104      172      193      174
91% of the time below zero is between 10:00 and 17:00
```

![Four curves of the mean price against the hour of the day. From April to June it falls from 123 EUR/MWh at 7 h to 11 at 13 h and rises to 179 at 20 h. From July to September it goes down to 49 and up to 203. From January to March and from October to December the dip at midday is much smaller, and the evening peak is at 18 h.](day-ahead-shape.svg "Mean day-ahead price in Belgium per hour of the day, local time, December 2025 to November 2026. Data: Bundesnetzagentur | SMARD.de, via Energy-Charts.info (CC BY 4.0).")

From April to September the price has a deep valley around 13 h and a peak at 20 h. In the other half year the valley
is shallow, and there are two peaks. (*Oct-Dec* is October and November 2026 with December 2025.) Below zero is a matter
of spring and summer middays.

## The most a battery could earn

A battery buys in the valley and sells at the peak. Take one of 1 MW and 2 MWh that keeps 90 % of the energy in a full
cycle, $\eta = 0.9$. Which quarter-hours are best is a linear program. For every step $t$ of $h = 0.25$ hours, with price $p_t$, it chooses the charging power
$c_t$, the discharging power $d_t$ (both in MW at the grid) and the stored energy $e_t$:

$$
\begin{aligned}
\max\; & \sum_t h\,p_t\,(d_t - c_t) \\
\text{with}\; & e_t = e_{t-1} + h \left( \sqrt{\eta}\,c_t - \frac{d_t}{\sqrt{\eta}} \right) \\
& c_t + d_t \le 1, \quad 0 \le e_t \le 2
\end{aligned}
$$

The battery starts empty. For a year that is 105,120 variables, but nearly all coefficients are zero, so sparse matrices
keep it small:

```python
import numpy as np
from scipy import sparse
from scipy.optimize import linprog

def battery(price, hours=2.0, efficiency=0.9, wear=0.0, step=0.25):
    """Best schedule of a battery of 1 MW; wear in EUR per MWh sold, step in hours."""
    n, p, one_way = len(price), price.to_numpy(), np.sqrt(efficiency)
    one = sparse.identity(n)
    change = one - sparse.eye(n, k=-1)                               # e[t] - e[t-1]
    found = linprog(
        step * np.concatenate([p, wear - p, np.zeros(n)]),           # linprog minimises
        A_eq=sparse.hstack([-step * one_way * one, step / one_way * one, change]), b_eq=np.zeros(n),
        A_ub=sparse.hstack([one, one, 0 * one]), b_ub=np.ones(n),
        bounds=[(0, 1)] * (2 * n) + [(0, hours)] * n,
    )
    charge, discharge, stored = found.x.reshape(3, n)
    plan = pd.DataFrame({"charge": charge, "discharge": discharge, "stored": stored}, index=price.index)
    plan["income"] = step * (p * (discharge - charge) - wear * discharge)
    return plan

for hours in (1, 2, 4, 8):
    plan = battery(price, hours)
    cycles = 0.25 * plan["discharge"].sum() / np.sqrt(0.9) / hours
    print(f"{hours} MWh: {plan['income'].sum():8,.0f} EUR, {cycles:5.0f} full cycles")
```

```text
1 MWh:   67,158 EUR,  1425 full cycles
2 MWh:  114,143 EUR,   968 full cycles
4 MWh:  180,718 EUR,   673 full cycles
8 MWh:  241,352 EUR,   414 full cycles
```

:::warning[This is an upper bound, not a forecast]
The program knows all prices of the year in advance: perfect foresight. A real battery has to bid before the prices are
known, so on the day-ahead market this battery could not have earned more, and would have earned less. Wear, grid fees,
taxes and the price of the battery itself are not in it. The bound is for this market only: a battery can also earn on the
intraday and balancing markets.
:::

For another zone, size or efficiency without code, and the same battery in 15 zones side by side, see
[what a battery can earn](/explore/battery). It empties the battery at the end of every day and counts energy at the grid, so its
amounts differ a little from these.

Twice the storage does not bring twice the money. The first MWh takes the best quarter-hours of a day, and
every next one has to do with a smaller difference in price.

## How much of it is foresight?

Compare with a battery on a timer, which knows nothing: it buys from 13 to 15 h and sells from 19 to 21 h, every day
of the year.

```python
plan = battery(price)
best = plan["income"].sum()

hour = price.index.hour
timer = 0.9 * price[(hour == 19) | (hour == 20)].sum() / 4 - price[(hour == 13) | (hour == 14)].sum() / 4
print(f"timer: {timer:,.0f} EUR, {timer / best:.0%} of the bound")

days = plan["income"].groupby(price.index.date).sum().sort_values(ascending=False)
print(f"the 10 best days bring {days.head(10).sum() / best:.0%}, the best is {days.index[0]} with {days.iloc[0]:,.0f} EUR")
```

```text
timer: 63,822 EUR, 56% of the bound
the 10 best days bring 10%, the best is 2026-06-24 with 1,814 EUR
```

The timer gets more than half, although its hours were chosen with the figure above, so also with hindsight. What
a real strategy earns depends on its price forecast. The next guide [makes one and tests it](/learn/guides/price-forecast-python), and you can compare
a few on [the forecasting page](/engineer/forecasting).

## Exercises

1. **Wear.** Every cycle ages the battery. Let it cost 20 EUR per MWh sold, with `battery(price, wear=20)`. How many cycles
   disappear, and how much income is left after the wear?
2. **One day at a time.** Run the program for every day separately, so that the battery starts each day empty and knows
   only the prices of that day.
3. **Hours instead of quarter-hours.** Use `price.resample("h").mean()` with `step=1`. What did the quarter-hours add?
4. **Another zone.** Change `BE` to `NL`, in the URL and in the name of the column.

The answers, for 2 MWh: (1) 407 of the 968 cycles disappear, and 87,302 of the 114,143 EUR is left. (2) 113,527 EUR, only 0.5 % less, so knowing more
than one day ahead hardly helps a battery of this size. (3) With hours it is 99,869 EUR; the quarter-hours add 14 %. (4) 119,271 EUR.

## What to look out for

- **Negative prices and the constraint on the sum.** At a negative price a battery is paid to waste energy. Without
  $c_t + d_t \le 1$ the program would charge and discharge at full power at once. With it, it can still divide a
  quarter-hour between the two, which it does in some quarter-hours below zero.
- **A small battery.** The program takes prices as given. A battery of hundreds of MW would change them, and lower its own income.
- **One year.** Prices of another year have other spreads. Repeat it for a few years before you draw a conclusion.
- **Day-ahead is not a bill.** Households and companies pay taxes, grid fees and a margin on top of it.

::tool[Compare the prices of several zones in the browser and download them]{href="/explore/markets"}

Where in a grid a battery is worth most, and why a large one lowers its own income, is in [storage in optimal power flow](/learn/guides/battery-opf-python).

If you want to connect such a battery or a solar plant, [Flexible connections](/learn/guides/flexible-connection) calculates
what the limits of the grid leave of it.
