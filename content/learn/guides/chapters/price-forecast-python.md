# Forecast day-ahead electricity prices in Python, and beat the naive forecast

It is easy to make a price forecast that looks good on paper and that nobody could have made in time. This
guide sets up a test that does not allow that. It scores the naive forecasts (tomorrow is like today, or
like last week) on nine months of Belgian prices, and then a ridge regression of a dozen lines of NumPy.

```sh
pip install pandas scipy
```

## What is known at the time of the auction

Bids for all hours of day D must be in at 12 h Brussels time on day D-1, and the prices come out about an hour
later. So a forecast for day D that is of any use is ready before noon on D-1. At that moment:

| | Known before noon on D-1? |
|---|---|
| Prices of D-1, all 24 hours | Yes, since the auction of D-2 |
| Prices of D | No, that is the forecast |
| Calendar of D: weekday, holidays | Yes |
| Generation and load of D-2 | Yes |
| Generation and load of D-1 | Only the first hours |
| Weather on D | Only as a forecast that was made before noon on D-1 |

Many mistakes are about the last two rows. Measured wind or weather of day D in a model for day D is
**look-ahead**: the test then gets information that a real forecast does not have.

## One row per day

The download is the one from [the guide on day-ahead prices](/learn/guides/day-ahead-prices-python), which explains
the user agent, the time zone and the licence. As all hours of a day are forecast at once, a table with one row per
day and one column per hour is the natural shape.

```python
import numpy as np
import pandas as pd

url = "https://openflux.eu/api/v1/prices/day-ahead?zone=BE&start=2025-11-30&end=2026-11-30&format=csv"
raw = pd.read_csv(url, comment="#", index_col="timestamp_utc", parse_dates=True,
                  storage_options={"User-Agent": "pandas"})
price = raw["BE"].tz_convert("Europe/Brussels").loc["2025-12-01":"2026-11-30"]

def by_day(price):
    """Mean price per hour: a row per local day, a column per hour."""
    table = price.groupby([price.index.tz_localize(None).normalize(), price.index.hour]).mean().unstack()
    return table.round(2).rename_axis(index="day", columns="hour")

table = by_day(price)
print(table.shape, "missing:", [f"{day:%d %B} {hour} h" for day, hour in table.isna().stack().loc[lambda x: x].index])
```

```text
(365, 24) missing: ['29 March 2 h']
```

The market has quarter-hours; this guide forecasts their mean per hour. The missing hour is the one that the clock skips in
spring. It gets a value from its neighbours when it is an input, and it is never scored. In autumn one
hour occurs twice, and the table has the mean.

## The naive forecasts

Three forecasts without any model:

- **yesterday**: the price of the same hour on D-1,
- **last week**: the same hour on D-7,
- **by weekday**: last week for Saturday, Sunday and Monday, yesterday for the other days. A Monday does not look like a Sunday.

December to February is kept apart as the first training data. The test starts on 1 March, for all forecasts, so that they
are scored on exactly the same hours.

```python
known = table.interpolate(axis=1)                  # only the missing hour, from the same day
actual = table.loc["2026-03-01":]
days = actual.index

forecast = {"yesterday": known.shift(1).loc[days], "last week": known.shift(7).loc[days]}
forecast["by weekday"] = forecast["yesterday"].copy()
other = days.day_of_week.isin([5, 6, 0])           # Saturday, Sunday, Monday
forecast["by weekday"][other] = forecast["last week"][other]

def mae(forecast):
    return (forecast - actual).abs().stack().mean()

for name, values in forecast.items():
    print(f"{name:11} MAE {mae(values):5.1f} EUR/MWh, relative to yesterday {mae(values) / mae(forecast['yesterday']):.2f}")
```

```text
yesterday   MAE  34.7 EUR/MWh, relative to yesterday 1.00
last week   MAE  46.6 EUR/MWh, relative to yesterday 1.34
by weekday  MAE  37.7 EUR/MWh, relative to yesterday 1.09
```

The last number is the one to look at. The MAE is the mean absolute error, and 35 EUR/MWh says little by itself: it depends on the zone and the year.
Divided by the MAE of a naive forecast on the same hours, it says whether the forecast adds anything: below 1 is
better than naive. Use the best naive forecast as the reference, which here is *yesterday*.

## A ridge regression

The model says that the 24 prices of a day are a linear function of 79 numbers: the 24 prices of D-1, of D-2 and of D-7, and a
0 or 1 for each weekday. After three months there are only 83 days to learn from, so ordinary least squares would fit
noise. Ridge regression keeps the coefficients small with a penalty $\lambda$:

$$
B = (Z^\top Z + \lambda I)^{-1} Z^\top (Y - \bar{Y})
$$

$Z$ has one row per past day with the 79 inputs, scaled to mean 0 and standard deviation 1, and $Y$ the 24 prices of that day.

```python
def ridge(history, day, penalty=100):
    """Forecast of the 24 prices of `day` from the days before it."""
    p = history.to_numpy()
    weekday = np.eye(7)[[*history.index.day_of_week, day.day_of_week]]
    x = np.hstack([p[6:], p[5:-1], p[:-6], weekday[7:]])       # D-1, D-2, D-7; the last row is for `day`
    y = p[7:]
    mean, std = x[:-1].mean(axis=0), x[:-1].std(axis=0)        # of the past days only
    z = (x - mean) / std
    past, now = z[:-1], z[-1]
    b = np.linalg.solve(past.T @ past + penalty * np.eye(x.shape[1]), past.T @ (y - y.mean(axis=0)))
    return y.mean(axis=0) + now @ b

def backtest(known, days, model=ridge, **options):
    """Every day a new fit, on the days before it and nothing else."""
    rows = [model(known.loc[:day - pd.Timedelta(days=1)], day, **options) for day in days]
    return pd.DataFrame(rows, index=days, columns=known.columns)

forecast["ridge"] = backtest(known, days)
print(f"ridge MAE {mae(forecast['ridge']):.1f} EUR/MWh, relative to yesterday {mae(forecast['ridge']) / mae(forecast['yesterday']):.2f}")
```

```text
ridge MAE 29.3 EUR/MWh, relative to yesterday 0.84
```

**16 % less error than the best naive forecast.** This is a rolling backtest: 275 fits, each with one more day
of history, as you would have done in reality. It takes less than a second.

The penalty of 100 and the inputs were chosen on the year before, December 2024 to November 2025, where the same model had an MAE of
18.1 against 22.8 for *yesterday*. That matters. If you try ten penalties on the test period and report the best, you have used the future too.

## Does it look ahead?

Do not trust the code, test it. Replace all prices from some midnight on by nonsense, and make the forecasts again. Those
up to and including that day may not change.

```python
for day in days[[0, 28, 100, 238, 274]]:
    spoiled = price.copy()
    spoiled[spoiled.index >= day.tz_localize("Europe/Brussels")] = 9999.0
    again = backtest(by_day(spoiled).interpolate(axis=1), days[days <= day])
    print(f"{day:%d %B}: largest change {(again - forecast['ridge'].loc[:day]).abs().max().max()} EUR/MWh")

def fit_on_all_days(history, day, penalty=100):
    """Wrong on purpose: adds the future to the history."""
    p, k = known.to_numpy(), known.index.get_loc(day)
    x = np.hstack([p[6:-1], p[5:-2], p[:-7], np.eye(7)[known.index.day_of_week[7:]]])
    z, y = (x - x.mean(axis=0)) / x.std(axis=0), p[7:]
    b = np.linalg.solve(z.T @ z + penalty * np.eye(x.shape[1]), z.T @ (y - y.mean(axis=0)))
    return y.mean(axis=0) + z[k - 7] @ b

print(f"fitted on the whole year: MAE {mae(backtest(known, days, fit_on_all_days)):.1f} EUR/MWh")
```

```text
01 March: largest change 0.0 EUR/MWh
29 March: largest change 0.0 EUR/MWh
09 June: largest change 0.0 EUR/MWh
25 October: largest change 0.0 EUR/MWh
30 November: largest change 0.0 EUR/MWh
fitted on the whole year: MAE 25.1 EUR/MWh
```

The last line is the same regression, fitted once on all days, also those after the forecast. It looks much better,
and nobody could have made it. A random split into training and test days makes a similar mistake.

## Month by month

```python
error = pd.DataFrame({name: (values - actual).abs().mean(axis=1) for name, values in forecast.items()})   # per day
months = error.groupby(error.index.month).mean()
months["ridge / yesterday"] = months["ridge"] / months["yesterday"]
months["ridge / by weekday"] = months["ridge"] / months["by weekday"]
print(months.rename_axis("month").round({name: 1 for name in forecast}).round(2).to_string())
print(f"ridge is better than yesterday on {(error['ridge'] < error['yesterday']).mean():.0%} of the days")
```

```text
       yesterday  last week  by weekday  ridge  ridge / yesterday  ridge / by weekday
month                                                                                
3           37.0       41.1        39.8   26.4               0.71                0.66
4           33.2       44.4        35.0   28.9               0.87                0.83
5           24.5       35.2        25.0   22.2               0.90                0.89
6           43.8       42.5        40.0   40.5               0.92                1.01
7           26.0       34.9        23.7   23.6               0.91                1.00
8           25.7       30.3        24.3   21.9               0.85                0.90
9           42.9       51.1        47.6   34.2               0.80                0.72
10          43.3       71.0        56.7   35.2               0.81                0.62
11          36.8       69.2        48.2   31.1               0.84                0.64
ridge is better than yesterday on 60% of the days
```

The regression beats *yesterday* in every month, but not by much from May to July: 8 to 10 %. **In June and July it is no better than
the forecast *by weekday*.** The two days with its largest error are 24 and 25 June. The price went to 1,038 EUR/MWh on the evening
of the 24th, which none of the four forecasts came near, and the day after the model still expected high prices.

![Two curves of the mean absolute error against the hour of the day. The naive forecast yesterday goes from 25 EUR/MWh at midnight to 46 at 13 h and back to 22 at 23 h. Ridge starts at 16, stays below it until 20 h, with a highest value of 41 at 14 h, and is slightly above it from 21 h on.](price-forecast-hours.svg "Mean absolute error per hour of the day, Belgium, March to November 2026. Calculated from data of Bundesnetzagentur | SMARD.de, via Energy-Charts.info (CC BY 4.0).")

The gain is in the night and the morning, up to a third. From 21 h on, the regression is no better than *yesterday*, and at 23 h it is 15 % worse. One
penalty and one set of inputs for all hours is simple, but not the best choice for each of them.

## Is the difference meaningful?

The gain could be luck. The Diebold-Mariano test takes the difference $d$ between the errors of two forecasts and asks whether its
mean could be zero. The 24 hours of a day come from one forecast and go wrong together, so $d$ is the difference per
day, not per hour. Days that follow each other are not independent either, so the variance of the mean includes the covariances up to 7 days
apart (Newey-West).

```python
from scipy.stats import norm

def diebold_mariano(d, lags=7):
    """Statistic and two-sided p-value for a series of daily differences in error."""
    d = d.to_numpy()
    e = d - d.mean()
    variance = e @ e + 2 * sum((1 - k / (lags + 1)) * (e[k:] @ e[:-k]) for k in range(1, lags + 1))
    statistic = d.sum() / np.sqrt(variance)
    return statistic, 2 * norm.sf(abs(statistic))

for name in ("yesterday", "last week", "by weekday"):
    d = error[name] - error["ridge"]
    print(f"{name:11} minus ridge: {d.mean():5.1f} EUR/MWh, DM {diebold_mariano(d)[0]:.1f}, p = {diebold_mariano(d)[1]:.0e}")

print("per month against yesterday, p =", ", ".join(
    f"{month}: {diebold_mariano(d)[1]:.2f}" for month, d in (error["yesterday"] - error["ridge"]).groupby(error.index.month)))
```

```text
yesterday   minus ridge:   5.5 EUR/MWh, DM 4.7, p = 2e-06
last week   minus ridge:  17.3 EUR/MWh, DM 6.0, p = 1e-09
by weekday  minus ridge:   8.5 EUR/MWh, DM 4.1, p = 5e-05
per month against yesterday, p = 3: 0.00, 4: 0.00, 5: 0.16, 6: 0.61, 7: 0.00, 8: 0.02, 9: 0.00, 10: 0.01, 11: 0.22
```

Over the nine months the gain is far larger than chance explains, against all three naive forecasts. Single months are a different story: in May, June and
November the difference with *yesterday* could well be luck, although in November it is 16 %. Thirty days are too few to rank two forecasts, unless
one is much better. A p-value also says nothing about size, so always give the gain next to it.

## Why not a percentage?

The MAPE divides each error by the price. Prices of electricity go through zero.

```python
nonzero = actual[actual != 0]                      # an error divided by 0 has no value

def percent(forecast):
    return ((forecast - nonzero).abs() / nonzero.abs()).stack()

for name, values in {**forecast, "always 0": 0 * known.loc[days]}.items():
    print(f"{name:11} MAPE {percent(values).mean():6.0%}   MAE {mae(values):6.1f}")

share = percent(forecast["ridge"])
small = nonzero.abs().stack() < 1
print(f"{(actual == 0).sum().sum()} hours have a price of exactly 0 and are left out")
print(f"{small.sum()} others lie between -1 and 1 EUR/MWh: {small.sum() / share.count():.0%} of the hours, "
      f"{share[small].sum() / share.sum():.0%} of the MAPE of ridge")
```

```text
yesterday   MAPE  2040%   MAE   34.7
last week   MAPE  2626%   MAE   46.6
by weekday  MAPE  2450%   MAE   37.7
ridge       MAPE  1973%   MAE   29.3
always 0    MAPE   100%   MAE  132.7
26 hours have a price of exactly 0 and are left out
218 others lie between -1 and 1 EUR/MWh: 3% of the hours, 96% of the MAPE of ridge
```

A forecast of 0 EUR/MWh for every hour, which is useless, has the lowest MAPE. The other values
come mostly from the few hours with a price near zero. Leaving those hours out does not repair it: you then no longer score the sunny
middays, which are the hard part. The MAE does not have this problem, and divided by the MAE of a naive forecast it can be compared between zones too.

## The Forecasting lab

The [Forecasting lab](/engineer/forecasting) runs a similar backtest for many zones, also for load. Its numbers are not
the same as here, because its setting is different:

- It issues at midnight UTC for the next 24 hours, and not before the auction. By then the real prices of nearly all those
  hours have been public for about half a day; the lab hides them from its models. So it compares models one to 24 hours ahead,
  and is not a copy of the auction timetable.
- Its days are UTC days, its training window is the last 14, 28 or 56 days, and its ridge is one equation for all hours, with the prices 24, 48 and 168
  hours before, the hour and the weekday.
- Its weather model uses weather of the day itself as if it had been known. The lab says so: those scores are too optimistic.

## Exercises

1. **Penalty.** Run `backtest(known, days, penalty=10)`, and also with 30, 300 and 1000. Is 100 the best on this period? May you change it now?
2. **A block bootstrap.** Draw weeks of `error` at random, with replacement, 10,000 times, and take the ratio of the mean
   errors each time. Between which values are 95 % of the ratios?
3. **Generation that was known.** Get load, wind and solar with `/api/v1/generation?country=be` (at most 93 days per request) and add
   their 72 hourly values of D-2 to the inputs. Does it help?
4. **Another zone.** Change `BE` to `NL`, in the URL and in the name of the column.

The answers: (1) An MAE of 28.7 with 10, 28.4 with 30, 31.0 with 300 and 34.0 with 1000, so 30 would have been a little better than 100 (29.3). You may not
report that as the result of this test, because you chose it with the test. You may use it for the next year. (2) The code below gives 0.79 to 0.91: the gain is between 9 and 21 %.
(3) No: the MAE goes up from 29.3 to 32.3. There are now 151 inputs for the same number of days, and the prices of D-1 are
probably newer news than the weather of D-2. (4) An MAE of 29.1 against 35.0 for *yesterday*, 17 % less.

```python
weeks = [week[["ridge", "yesterday"]].sum().to_numpy() for _, week in error.groupby(np.arange(len(error)) // 7)]
draws = np.random.default_rng(0).choice(weeks, size=(10_000, len(weeks))).sum(axis=1)
print(np.quantile(draws[:, 0] / draws[:, 1], [0.025, 0.975]).round(2))
```

```text
[0.79 0.91]
```

## What to look out for

- **Weather needs archived forecasts.** `/api/v1/weather` has the last 70 days and the next 6, and its past hours are not what was forecast at the
  time. So it cannot be used for an honest backtest over this period. A better model needs the forecasts of wind, solar and load as they were
  before noon on D-1, because the price depends on them.
- **Revised data.** Generation published today for last March may have been corrected since. In March you would have had the first version.
- **Holidays.** The model treats 1 May 2026, a Friday, as any other Friday. It is one of its six worst days.
- **One zone, nine months.** Another year can give another gain. Repeat it before you draw a general conclusion.
- **MAE is not money.** A battery needs the right order of the hours more than the right level.
  The bound in [the guide on prices](/learn/guides/day-ahead-prices-python) shows what a perfect forecast would earn.

::tool[Compare forecasts for other zones in the Forecasting lab]{href="/engineer/forecasting"}

A longer treatment, with an open benchmark and more on testing, is J. Lago and others,
[Forecasting day-ahead electricity prices](https://doi.org/10.1016/j.apenergy.2021.116983), Applied Energy 293 (2021).
