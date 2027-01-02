# Sag and tension in Python: how low does a hot line hang?

A conductor that heats up gets longer and hangs lower. How low it may hang often decides how much current a line can carry.
This guide solves the change-of-state equation with the catenary itself in a few lines of SciPy, gets the table of a
published example, and turns it around: which temperature may the conductor reach? To try your own
span without code, use the [calculator](/engineer/sag-tension).

![Sag against the temperature of the conductor, for a span of 366 metres. The line rises from 12.8 metres at minus 40 degrees to 17.1 metres at 100 degrees and flattens a little. Five published values lie on it. A dashed line marks 16 metres, which the conductor reaches at 64 degrees.](sag-tension.svg "The span of this guide. The dots are the values of the manual, the line is the code below.")

```sh
pip install numpy scipy
```

## The conductor

The example is in the
[Transmission Line Design Manual](https://www.usbr.gov/tsc/techreferences/mands/mands-pdfs/TrnsLine.pdf) of the United States
Bureau of Reclamation (1980, figure 9): an ACSR conductor of 26 aluminium and 7 steel strands, called Drake, in a span of 366 m.

```python
import numpy as np
from scipy.optimize import brentq

span = 366.0              # m
weight = 15.9657          # N/m
area = 468.0              # mm2, aluminium and steel
modulus = 74.188          # GPa
expansion = 18.9e-6       # per degree C
strength = 140_118.0      # N

stiffness = modulus * area * 1e3       # E A in N
```

## The catenary

A conductor that bends freely has the same horizontal tension $H$ everywhere. With $a = H / w$ its sag and its length are

$$
D = a\left(\cosh\frac{S}{2a} - 1\right), \qquad L = 2a \sinh\frac{S}{2a}
$$

and the tension grows from $H$ at the lowest point to $H + wD$ at the supports:

```python
def sag(h, w=weight, s=span):
    return h / w * (np.cosh(w * s / 2 / h) - 1)

def length(h, w=weight, s=span):
    return 2 * h / w * np.sinh(w * s / 2 / h)

h = 18_405.0
print(f"sag {sag(h):.3f} m, parabola {weight * span**2 / 8 / h:.3f} m")
print(f"length {length(h):.3f} m, {1000 * (length(h) - span):.0f} mm more than the span")
print(f"tension at the support {h + weight * sag(h):.0f} N")
```

```text
sag 14.556 m, parabola 14.525 m
length 367.539 m, 1539 mm more than the span
tension at the support 18637 N
```

The conductor is only one and a half metres longer than the span, and hangs fourteen and a half metres lower. That is why a few
centimetres matter.

## Another temperature

What stays the same is the conductor itself. Take away its tension, and its length depends on the temperature only. So
calculate that length in the known condition, let it expand, and look for the tension that gives the same length again:

```python
def mean_tension(h, w=weight, s=span):
    """Average along the conductor, which is what stretches it."""
    a = h / w
    return h * (s / 2 + a / 2 * np.sinh(s / a)) / length(h, w, s)

def slack(h, w=weight, s=span):
    """Length without tension."""
    return length(h, w, s) / (1 + mean_tension(h, w, s) / stiffness)

def change(h, warmer, w=weight, w_new=weight, stretch=0.0, s=span):
    """Horizontal tension in another condition."""
    target = slack(h, w, s) * (1 + expansion * warmer) * (1 + stretch)
    return brentq(lambda x: slack(x, w_new, s) - target, w_new * s / 40, stiffness)
```

Without that average, and with a parabola, this becomes the cubic equation of the textbooks. The computer has no need for it.

The manual starts from a tension of 20,061 N at the support at −18 °C and gives four more temperatures, 30 °F apart:

```python
published = [(-18, 13.495, 20061), (-1, 14.033, 19312), (15.5, 14.556, 18638), (32, 15.063, 18029), (49, 15.557, 17475)]

cold = brentq(lambda h: h + weight * sag(h) - 20061, 10_000, 20_061)
print(" degC   sag  manual   tension  manual")
for k, (celsius, sag_manual, tension_manual) in enumerate(published):
    h = change(cold, k * 30 / 1.8)
    print(f"{celsius:5}  {sag(h):.2f}   {sag_manual:.2f}   {h + weight * sag(h):7.0f}   {tension_manual}")
```

```text
 degC   sag  manual   tension  manual
  -18  13.50   13.49     20061   20061
   -1  14.04   14.03     19309   19312
 15.5  14.56   14.56     18634   18638
   32  15.07   15.06     18023   18029
   49  15.56   15.56     17468   17475
```

## How hot may it get?

Say the lowest point may hang 16 m below the supports, and no lower. The sag grows with the temperature, so this is
one more root:

```python
def hottest(limit, s=span, h=cold):
    return -18 + brentq(lambda warmer: sag(change(h, warmer, s=s), s=s) - limit, 0, 300)

print(f"16 m of sag at {hottest(16.0):.0f} degC")
for more in (0.25, 0.5, 1.0):
    print(f"{more:.2f} m more room: {hottest(16.0 + more):.0f} degC")
```

```text
16 m of sag at 64 degC
0.25 m more room: 73 degC
0.50 m more room: 81 degC
1.00 m more room: 100 degC
```

Every half metre of clearance is worth about 17 °C here. A heat balance of the conductor, with sun and wind, turns that
temperature into a current: the [thermal rating](/engineer/line-rating) of the line. [Dynamic line rating in
Python](/learn/guides/dynamic-line-rating-python) does that for every hour of a year.

## Ice and wind

Ice adds weight and wind pushes sideways, so the conductor hangs in a plane at an angle. In that plane, use the
size of both together as the weight:

```python
diameter = 28.14                                       # mm

def loaded(ice=0.0, wind=0.0):
    """N/m down and sideways, with ice in mm of 900 kg/m3 and wind in Pa."""
    down = weight + 9.80665 * 900 * np.pi * (diameter + ice) * ice * 1e-6
    return down, wind * (diameter + 2 * ice) * 1e-3

everyday = change(cold, 33)                            # 15 degC
for name, celsius, ice, wind in [("hot", 75, 0, 0), ("frost", -25, 0, 0), ("ice and wind", -5, 20, 200), ("storm", 5, 0, 900)]:
    down, side = loaded(ice, wind)
    w = np.hypot(down, side)
    h = change(everyday, celsius - 15, w_new=w)
    top = h + w * sag(h, w)
    print(f"{name:13} {top / 1000:5.1f} kN, {100 * top / strength:4.1f} %   down {sag(h, w) * down / w:5.2f} m   sideways {sag(h, w) * side / w:5.2f} m")
```

```text
hot            16.7 kN, 11.9 %   down 16.32 m   sideways  0.00 m
frost          20.4 kN, 14.6 %   down 13.26 m   sideways  0.00 m
ice and wind   49.5 kN, 35.3 %   down 14.67 m   sideways  4.69 m
storm          34.0 kN, 24.3 %   down  7.99 m   sideways 12.67 m
```

The ice and the wind are made up; the standard for your country has the values to use. Ice pulls hardest, which the towers must
hold. The hot day brings the conductor lowest, and the storm blows it almost 13 m to the side, so it also needs room there.

## Several spans

Between two strain towers the insulators hang free, so all spans get the same horizontal tension. Together they behave as
one *ruling span*. Calculate the tension with that one and the sag of each span with its own length:

```python
spans = np.array([250.0, 300.0, 400.0])
ruling = np.sqrt((spans**3).sum() / spans.sum())
print(f"ruling span {ruling:.0f} m")
for warmer in (0, 60):
    h = change(25_000.0, warmer, s=ruling)
    print(f"{15 + warmer} degC: {h / 1000:.2f} kN, sags " + ", ".join(f"{sag(h, s=s):.2f} m" for s in spans))
```

```text
ruling span 335 m
15 degC: 25.00 kN, sags 4.99 m, 7.19 m, 12.79 m
75 degC: 20.26 kN, sags 6.16 m, 8.88 m, 15.80 m
```

## Limits

- One modulus of elasticity. At its first heavy load a conductor stretches more than afterwards, and it creeps for years. The
  argument `stretch` takes that lasting part. The manual counts 0.000842 for both together in this example.
- When an aluminium conductor with a steel core gets hot, the aluminium goes slack and the steel carries alone. The sag then
  grows more slowly than here.
- Supports at the same height. The [calculator](/engineer/sag-tension) also takes a slope.
- An exercise, and not a stringing table to build a line with.

::tool[Fill in a span and see its sag and tension]{href="/engineer/sag-tension"}

There are [practice problems](/learn/practice/sag) too, with other numbers every time. The electrical side of the same line is in
[Line impedance in Python](/learn/guides/line-parameters-python).
