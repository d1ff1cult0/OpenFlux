# Dynamic line rating in Python: a year of real weather

An overhead line has one rating on paper, and another one every hour of the year. This guide writes the heat balance of IEEE 738 in
20 lines of NumPy, checks it on the example of the standard, and runs it over a year of weather in the north of Germany. The
questions are how often the line could carry more, how much more, and in which hours it is less than the paper says. For
one weather at a time, without code, use the [line rating calculator](/engineer/line-rating).

![Rating of the line in ampere against the share of the hours of 2025 that have at least that rating. With the real weather it falls from about 2500 to 800 ampere and is above the static rating of 856 ampere in all but 6 hours. With half of the wind the curve is about 270 ampere lower on average.](dynamic-line-rating.svg "All hours of 2025, sorted. Weather data by Open-Meteo.com. The code for the figure is the code below.")

```sh
pip install numpy pandas
```

## The heat balance

In steady weather a conductor loses as much heat to the air ($q_c$) and by radiation ($q_r$) as it gets from its current and
the sun ($q_s$). At the highest temperature that is allowed, that gives the rating:

$$
I = \sqrt{\frac{q_c + q_r - q_s}{R(T)}}
$$

Every quantity below is per metre of conductor and can be an array with one value per hour:

```python
import numpy as np
import pandas as pd

# ACSR 26/7 "Drake", as in the example of the standard
diameter = 0.02814                                         # m
emissivity = absorptivity = 0.8
resistance = lambda t: (0.07283 + (0.08688 - 0.07283) * (t - 25) / 50) / 1000   # ohm/m

def rating(air, wind, angle, sun, limit=80.0):
    """Ampere. Air in degrees C, wind in m/s, its angle with the line in degrees, sun in W/m2."""
    film = (limit + air) / 2
    density = 1.293 / (1 + 0.00367 * film)
    viscosity = 1.458e-6 * (film + 273) ** 1.5 / (film + 383.4)
    conductivity = 2.424e-2 + 7.477e-5 * film - 4.407e-9 * film**2
    reynolds = diameter * density * wind / viscosity
    phi = np.radians(angle)
    direction = 1.194 - np.cos(phi) + 0.194 * np.cos(2 * phi) + 0.368 * np.sin(2 * phi)
    forced = direction * conductivity * (limit - air) * np.maximum(1.01 + 1.35 * reynolds**0.52, 0.754 * reynolds**0.6)
    still = 3.645 * np.sqrt(density) * diameter**0.75 * (limit - air) ** 1.25
    radiated = 17.8 * diameter * emissivity * (((limit + 273) / 100) ** 4 - ((air + 273) / 100) ** 4)
    heat = np.maximum(forced, still) + radiated - absorptivity * sun * diameter
    return np.sqrt(np.maximum(heat, 0) / resistance(limit))

print(f"example of IEEE 738: {rating(40.0, 0.61, 90.0, 997.0, limit=100.0):.0f} A, the standard says 1025 A")
```

```text
example of IEEE 738: 1025 A, the standard says 1025 A
```

Each of the formulas for the air is too low outside its own range of wind, which is why the largest one counts.

## The rating on paper

A *static* rating takes poor weather for the whole year. What that is differs per country and operator. Here it is 35 °C, full sun and a
breeze of 0.6 m/s across the line, with a conductor of at most 80 °C:

```python
static = rating(35.0, 0.6, 90.0, 1000.0)
print(f"static rating {static:.0f} A, {np.sqrt(3) * 220 * static / 1000:.0f} MVA at 220 kV")
```

```text
static rating 856 A, 326 MVA at 220 kV
```

## A year of weather

[Open-Meteo](https://open-meteo.com/) has hourly weather of the past for every place, calculated by weather models from
measurements, under CC BY 4.0 and free for non-commercial use. The line is made up. It runs from north to south near
54.0° N, 9.5° E:

```python
url = ("https://archive-api.open-meteo.com/v1/archive?latitude=54.0&longitude=9.5&start_date=2025-01-01&end_date=2025-12-31"
       "&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,direct_normal_irradiance,diffuse_radiation"
       "&wind_speed_unit=ms&timezone=UTC&format=csv")
w = pd.read_csv(url, skiprows=3, index_col=0, parse_dates=True)
w.columns = ["air", "wind", "from", "direct", "diffuse"]

azimuth = 0.0                                              # of the line, degrees from north
turn = (w["from"] - azimuth) % 180
w["angle"] = np.minimum(turn, 180 - turn)                  # 0 along the line, 90 across it
w["sun"] = w.direct + w.diffuse                            # as if the conductor always faces the sun
print(w[["air", "wind", "angle", "sun"]].describe().loc[["mean", "min", "max"]].round(1))
```

```text
       air  wind  angle     sun
mean   9.9   4.2   49.4   212.4
min   -8.0   0.0    0.0     0.0
max   31.2  13.2   90.0  1012.7
```

The sun is counted as if the conductor always faces it, which is a little too much and so on the safe side.

## Every hour

```python
w["amps"] = rating(w.air, w.wind, w.angle, w.sun)

print(f"mean {w.amps.mean():.0f} A, {100 * (w.amps.mean() / static - 1):.0f} % above the static rating")
for share in (0.01, 0.05, 0.5, 0.95):
    print(f"{100 * (1 - share):3.0f} % of the hours have at least {w.amps.quantile(share):5.0f} A")
```

```text
mean 1700 A, 98 % above the static rating
 99 % of the hours have at least  1014 A
 95 % of the hours have at least  1195 A
 50 % of the hours have at least  1712 A
  5 % of the hours have at least  2171 A
```

On average this line could carry almost twice what the paper says. The static rating is not that low by mistake: it has to
hold in the worst hour too. And there are hours that are worse still:

```python
low = w[w.amps < static]
print(f"{len(low)} hours below the static rating:")
print(low[["air", "wind", "angle", "sun", "amps"]].round(1).to_string())
```

```text
6 hours below the static rating:
                      air  wind  angle    sun   amps
time                                                
2025-04-12 16:00:00  16.9   0.2   34.0  794.2  842.8
2025-05-13 16:00:00  20.9   0.4   16.0  820.0  801.6
2025-08-14 15:00:00  29.9   0.4   36.0  589.0  830.6
2025-08-18 10:00:00  20.5   0.6    5.0  914.5  790.3
2025-08-18 16:00:00  23.0   1.4    2.0  776.0  853.9
2025-09-06 14:00:00  19.5   0.2   11.0  733.4  828.2
```

None of them is extremely hot. The air hardly moves, or moves along the line, and the sun shines. Somebody who only looks at the
thermometer misses them.

## When it is windy

```python
names = ["under 2", "2 to 4", "4 to 6", "6 to 8", "over 8"]
classes = pd.cut(w.wind, [-1, 2, 4, 6, 8, 99], labels=names)
print(w.groupby(classes, observed=True).amps.agg(["size", "mean", "min"]).round(0).astype(int).to_string())
```

```text
         size  mean   min
wind                     
under 2  1138  1305   790
2 to 4   3231  1589   871
4 to 6   2899  1804  1182
6 to 8   1178  1995  1315
over 8    314  2206  1544
```

This is why dynamic line rating and wind farms go together. With more than 6 m/s the line always carries at least half as much again as
on paper, and those are the hours in which the wind farms behind it need it.

## How much of it can one count on?

The wind of a weather model is that of open land, 10 m above the ground. A span behind trees has less, and the span with the poorest
cooling counts for the whole line. Suppose that the line really gets half of that wind. Then compare what different rules
promise with what the line can carry: a rule is unsafe in every hour in which it promises more.

```python
real = rating(w.air, 0.5 * w.wind, w.angle, w.sun)

rules = {
    "static": pd.Series(static, w.index),
    "air temperature only": rating(w.air, 0.6, 90.0, 1000.0),
    "all weather, full wind": w.amps,
    "all weather, 40 % of the wind": rating(w.air, 0.4 * w.wind, w.angle, w.sun),
}
print(f"the line itself: mean {real.mean():.0f} A")
for name, promised in rules.items():
    over = promised - real
    print(f"{name:30} mean {promised.mean():5.0f} A, {(over > 0).sum():5} hours too high, at most {max(over.max(), 0):4.0f} A")
```

```text
the line itself: mean 1429 A
static                         mean   856 A,    31 hours too high, at most  131 A
air temperature only           mean  1111 A,   777 hours too high, at most  230 A
all weather, full wind         mean  1700 A,  8691 hours too high, at most  433 A
all weather, 40 % of the wind  mean  1356 A,     0 hours too high, at most    0 A
```

- **The static rating** is too high in 31 hours, when the air hardly moves in the sun.
- **Air temperature only** needs no more than a thermometer and gives 30 % on top. But it still counts on a breeze of 0.6 m/s
  across the line. On a calm day the 35 °C of the static rating made up for that, and now nothing does: 777 hours are too high.
- **All weather, with the wind of the model** is too high nearly always. An error in the wind goes straight into the rating.
- **All weather, with some margin** is never too high here, because the margin covers the error that was assumed. It still gives
  58 % more than the static rating.

So the gain is in the wind, and so is the risk. That is why operators measure at the line itself, on more than one span, and
keep a margin for what they do not know.

## Limits

- Hourly means. Wind comes and goes within an hour, and a conductor follows within some ten minutes.
- One point of weather for the whole line, from a model with cells of kilometres.
- The conductor is not always the limit. Joints, breakers and transformers have ratings of their own, and the network must also
  [survive an outage](/learn/guides/n-1-python).
- The highest temperature follows from the clearance below the line: see [sag and tension in Python](/learn/guides/sag-tension-python).

To use such a series in a study, give every hour its own rating in MVA: $\sqrt{3}\,V I$, as in
[line rating from kA to MVA](/learn/guides/line-rating-ka-mva).

::tool[Rate a line in the weather of today]{href="/engineer/line-rating"}

Weather data by [Open-Meteo.com](https://open-meteo.com/), CC BY 4.0.
