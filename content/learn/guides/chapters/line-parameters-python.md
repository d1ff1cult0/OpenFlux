# Line impedance in Python: Carson's equations and Kron reduction

A power flow needs R, X and B of every line. For an overhead line they follow from the positions of the
conductors. This guide calculates them with 30 lines of NumPy, gets the published matrix of the IEEE 13-node test
feeder, and shows what the short formula with GMD and GMR leaves out. To fill in your own tower without code, use the
[calculator](/engineer/line-parameters).

```sh
pip install numpy
```

## The line

Line 601 of the IEEE 13-node feeder has three phase conductors next to each other and a neutral below them. Its data is
American, so this first goes to SI units:

```python
import numpy as np

foot, mile, inch = 0.3048, 1609.344, 0.0254             # metres

#               a     b    c    neutral
x = np.array([2.5, 0.0, 7.0, 4.0]) * foot               # sideways
h = np.array([29., 29., 29., 25.]) * foot               # height above the ground
r = np.array([0.1859, 0.1859, 0.1859, 0.592]) / mile    # AC resistance, ohm per metre
gmr = np.array([0.0313, 0.0313, 0.0313, 0.00814]) * foot
radius = np.array([0.927, 0.927, 0.927, 0.563]) / 2 * inch
f, soil = 60.0, 100.0                                   # Hz, ohm metre
```

The *geometric mean radius* (GMR) is a little smaller than the radius, because there is a magnetic field inside the conductor
as well. For a solid round wire it is 0.7788 times the radius. For a wire with a steel core take it from the datasheet:
for the neutral here it is only 0.35 times.

## Series impedance with the ground as return

Current that does not come back through another conductor returns through the ground. Carson solved that in 1926 with a
series; its first terms are enough at 50 or 60 Hz. They act as if the return current flows at a depth $D_e$:

$$
z_{ii} = R_i + \frac{\pi^2 f}{10^7} + j\omega\,2\cdot10^{-7}\ln\frac{D_e}{\text{GMR}_i}, \qquad
z_{ij} = \frac{\pi^2 f}{10^7} + j\omega\,2\cdot10^{-7}\ln\frac{D_e}{D_{ij}}
$$

in ohm per metre, with $D_e = 658.87\sqrt{\rho/f}$ metres:

```python
def series(x, h, r, gmr, f, soil):
    """Impedance matrix in ohm per metre, one row per conductor."""
    distance = np.hypot(x[:, None] - x, h[:, None] - h)
    np.fill_diagonal(distance, gmr)
    depth = 658.87 * np.sqrt(soil / f)
    ground = np.pi**2 * f * 1e-7
    return np.diag(r) + ground + 2j * np.pi * f * 2e-7 * np.log(depth / distance)

z = series(x, h, r, gmr, f, soil)
print(f"return path at {658.87 * np.sqrt(soil / f):.0f} m, matrix {z.shape}")
```

```text
return path at 851 m, matrix (4, 4)
```

## Kron reduction

The neutral is earthed, so its voltage is zero, and that equation can be used to take it out:

$$
Z_{abc} = Z_{pp} - Z_{pn}\,Z_{nn}^{-1}\,Z_{np}
$$

```python
def reduce(matrix, keep=3):
    """Eliminates the conductors after the first `keep`, which are at zero voltage."""
    p, n = slice(None, keep), slice(keep, None)
    return matrix[p, p] - matrix[p, n] @ np.linalg.solve(matrix[n, n], matrix[n, p])

z_abc = reduce(z)
np.set_printoptions(precision=4, suppress=True)
print(z_abc * mile)
```

```text
[[0.3465+1.018j  0.156 +0.5017j 0.158 +0.4237j]
 [0.156 +0.5017j 0.3375+1.0478j 0.1535+0.3849j]
 [0.158 +0.4237j 0.1535+0.3849j 0.3414+1.0349j]]
```

These are the values in ohm per mile that the documents of the test feeder give for configuration 601, for example
0.3465 + j1.0179 for phase a:

```python
published = np.array([
    [0.3465 + 1.0179j, 0.1560 + 0.5017j, 0.1580 + 0.4236j],
    [0.1560 + 0.5017j, 0.3375 + 1.0478j, 0.1535 + 0.3849j],
    [0.1580 + 0.4236j, 0.1535 + 0.3849j, 0.3414 + 1.0348j],
])
print(f"largest difference {abs(z_abc * mile - published).max():.5f} ohm per mile")
```

```text
largest difference 0.00007 ohm per mile
```

## Positive and zero sequence

The phases are not equal: b is at the edge and a in the middle. A power flow with one phase assumes that they are, as in
a line whose phases change places along the way (transposition). The matrix of such a line has the average of the
diagonal and that of the other elements:

```python
def sequences(matrix):
    own = np.trace(matrix) / 3
    mutual = (matrix.sum() - np.trace(matrix)) / 6
    return own - mutual, own + 2 * mutual

z1, z0 = sequences(z_abc)
print(f"positive sequence {z1 * 1000:.4f} ohm/km")
print(f"zero sequence     {z0 * 1000:.4f} ohm/km")
```

```text
positive sequence 0.1156+0.3708j ohm/km
zero sequence     0.4060+1.1850j ohm/km
```

`z1` is what goes into a balanced power flow. The zero sequence matters for earth faults and unbalance.

## Capacitance

For the electric field, the ground is a mirror: every conductor has an image as far below the ground as it hangs above. The
potential coefficients reduce in the same way, and the inverse is the capacitance matrix:

```python
def capacitance(x, h, radius):
    """Capacitance matrix of the phases in farad per metre."""
    distance = np.hypot(x[:, None] - x, h[:, None] - h)
    np.fill_diagonal(distance, radius)
    image = np.hypot(x[:, None] - x, h[:, None] + h)
    return np.linalg.inv(reduce(np.log(image / distance) / (2 * np.pi * 8.854e-12)))

c = capacitance(x, h, radius)
print(2 * np.pi * f * c * 1e6 * mile)
c1, c0 = sequences(c)
print(f"C1 = {c1 * 1e12:.2f} nF/km, C0 = {c0 * 1e12:.2f} nF/km")
```

```text
[[ 6.3004 -2.0016 -1.2649]
 [-2.0016  5.958  -0.7476]
 [-1.2649 -0.7476  5.6359]]
C1 = 12.04 nF/km, C0 = 5.42 nF/km
```

In µS per mile. The published matrix has 6.2998, 5.9597 and 5.6386 on its diagonal, a difference of 0.1 % or less.

## What the short formula leaves out

By hand, one uses the geometric mean distance (GMD) of the phases, and forgets about the neutral and the ground:

$$
X_1 = \omega\,2\cdot10^{-7}\ln\frac{\text{GMD}}{\text{GMR}}, \qquad C_1 = \frac{2\pi\varepsilon_0}{\ln(\text{GMD}/r)}
$$

```python
gmd = np.cbrt(np.prod([np.hypot(x[i] - x[j], h[i] - h[j]) for i, j in ((0, 1), (1, 2), (0, 2))]))
short_x = 2 * np.pi * f * 2e-7 * np.log(gmd / gmr[0])
short_c = 2 * np.pi * 8.854e-12 / np.log(gmd / radius[0])
print(f"X1: {1000 * short_x:.4f} by hand, {1000 * z1.imag:.4f} ohm/km with everything")
print(f"C1: {1e12 * short_c:.2f} by hand, {1e12 * c1:.2f} nF/km with everything")

for rho in (10, 100, 1000):
    one, zero = sequences(reduce(series(x, h, r, gmr, f, rho)))
    print(f"soil {rho:>4} ohm m: X1 {1000 * one.imag:.4f}, X0 {1000 * zero.imag:.4f} ohm/km")
```

```text
X1: 0.3709 by hand, 0.3708 ohm/km with everything
C1: 11.81 by hand, 12.04 nF/km with everything
soil   10 ohm m: X1 0.3708, X0 1.0996 ohm/km
soil  100 ohm m: X1 0.3708, X0 1.1850 ohm/km
soil 1000 ohm m: X1 0.3708, X0 1.2560 ohm/km
```

For the positive sequence the formula by hand is good enough. The zero sequence depends on the soil and the neutral, which it does not have.

## Bundles

Lines above 200 kV have two to four conductors per phase. That lowers the reactance, because the field spreads around a larger
conductor. A bundle acts as one conductor with a larger GMR:

```python
def bundle(size, count, spacing):
    """GMR or radius of a bundle whose neighbours are `spacing` apart, on a circle."""
    if count == 1:
        return size
    circle = spacing / (2 * np.sin(np.pi / count))
    return (count * size * circle ** (count - 1)) ** (1 / count)

for count in (1, 2, 3, 4):
    g, a = bundle(0.0107, count, 0.4), bundle(0.0132, count, 0.4)
    reactance = 2 * np.pi * 50 * 2e-4 * np.log(12.6 / g)
    nf = 2 * np.pi * 8.854 / np.log(12.6 / a)
    surge = np.sqrt(reactance / (2 * np.pi * 50 * nf * 1e-9))
    print(f"{count} per phase: X {reactance:.3f} ohm/km, C {nf:.1f} nF/km, natural load at 380 kV {380**2 / surge:.0f} MW")
```

```text
1 per phase: X 0.444 ohm/km, C 8.1 nF/km, natural load at 380 kV 346 MW
2 per phase: X 0.331 ohm/km, C 10.8 nF/km, natural load at 380 kV 462 MW
3 per phase: X 0.293 ohm/km, C 12.1 nF/km, natural load at 380 kV 521 MW
4 per phase: X 0.268 ohm/km, C 13.2 nF/km, natural load at 380 kV 568 MW
```

This is a made-up 380 kV line with a GMD of 12.6 m, at 50 Hz.

## Into a power flow

Multiply by the length, and divide by the base impedance. For a 60 km line at 110 kV on 100 MVA with 0.12 + j0.406 ohm and
8.97 nF per km:

```python
base = 110**2 / 100
print(f"r = {0.12 * 60 / base:.5f}, x = {0.406 * 60 / base:.5f}, b = {2 * np.pi * 50 * 8.97e-9 * 60 * base:.5f} pu")
```

```text
r = 0.05950, x = 0.20132, b = 0.02046 pu
```

These three numbers are the `r`, `x` and `b` of a branch in MATPOWER, and the start of a
[Y-bus matrix](/learn/guides/y-bus-python). For pandapower, use the values per kilometre in `create_line_from_parameters`. The rating is
another matter: [from kA to MVA](/learn/guides/line-rating-ka-mva).

## Limits

- The first terms of Carson's series are made for power frequency. For harmonics or lightning, take more terms or
  Deri's complex depth.
- Cables with a screen need the impedance of the screen as well, and other formulas for the capacitance.
- Bends of the line, the towers themselves and the sag are left out. For the height, use that at the tower minus two thirds of the sag.

::tool[Fill in a tower and see its line parameters]{href="/engineer/line-parameters"}

What the values do in a network is in [The network model](/learn/power-flow-fundamentals/network-model), and for one long line in the
[transmission line calculator](/engineer/transmission-line).
