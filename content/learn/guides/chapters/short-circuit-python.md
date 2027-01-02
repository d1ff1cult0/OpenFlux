# Short-circuit calculation in Python: symmetrical components, and IEC 60909 by hand

A fault current follows from one impedance per sequence: that of the network, seen from the fault. This guide computes them for a small
network with NumPy, solves the four kinds of faults, and finds the voltages everywhere, also behind star-delta transformers. The last part does
the same by the standard IEC 60909, and gets the numbers of pandapower.

## Three sequence networks

```sh
pip install numpy pandapower
```

Two generators feed a triangle of lines through transformers of vector group Dyn11, with the delta winding on the side of the generator. All values are in per unit
on 100 MVA:

```python
import numpy as np

#             bus   X1    X2    X0    Xn
machines = [(1,    0.15, 0.15, 0.05, 0.00),
            (5,    0.20, 0.20, 0.08, 0.02)]
#               delta star  X
transformers = [(1,   2,    0.10),
                (5,   4,    0.12)]
#         from  to   X1    X0
lines = [(2,    3,   0.10, 0.30),
         (3,    4,   0.12, 0.36),
         (2,    4,   0.20, 0.60)]
n = 5

def z_bus(series, to_ground):
    Y = np.zeros((n, n), dtype=complex)
    for f, t, x in series:
        y = 1 / (1j * x)
        Y[f-1, f-1] += y
        Y[t-1, t-1] += y
        Y[f-1, t-1] -= y
        Y[t-1, f-1] -= y
    for bus, x in to_ground:
        Y[bus-1, bus-1] += 1 / (1j * x)
    return np.linalg.inv(Y)

through = [(f, t, x1) for f, t, x1, _ in lines] + transformers
Z1 = z_bus(through, [(bus, x1) for bus, x1, _, _, _ in machines])
Z2 = z_bus(through, [(bus, x2) for bus, _, x2, _, _ in machines])
Z0 = z_bus([(f, t, x0) for f, t, _, x0 in lines],
           [(bus, x0 + 3 * xn) for bus, _, _, x0, xn in machines]
           + [(star, x) for _, star, x in transformers])

for name, Z in (("Z1", Z1), ("Z2", Z2), ("Z0", Z0)):
    print(name, "seen from each bus: j", np.diag(Z).imag.round(4))
```

```text
Z1 seen from each bus: j [0.1167 0.1574 0.1949 0.1682 0.1407]
Z2 seen from each bus: j [0.1167 0.1574 0.1949 0.1682 0.1407]
Z0 seen from each bus: j [0.05   0.0813 0.2182 0.093  0.14  ]
```

The zero sequence is where most mistakes are made:

- The three equal currents return through the neutral, so a reactor there counts **three times**: $X_0 + 3X_n$.
- A transformer with a grounded star and a delta winding is a path **to ground** on the side of the star, and an open circuit on the side of the delta. It is not a
  branch between its two buses.
- Without any path to ground the matrix has no inverse. That is not an error of the program: $Z_0$ is infinite, and a fault of one phase to ground then has no current
  in this model.

## The four faults

Each kind of fault connects the three networks in another way:

| Fault | Connection | Positive-sequence current |
| --- | --- | --- |
| Three phases | positive only | $V/(Z_1+Z_f)$ |
| One phase to ground | in series | $V/(Z_1+Z_2+Z_0+3Z_f)$ |
| Two phases | positive and negative in parallel | $V/(Z_1+Z_2+Z_f)$ |
| Two phases to ground | all in parallel | $V/\left(Z_1+\frac{Z_2(Z_0+3Z_f)}{Z_2+Z_0+3Z_f}\right)$ |

```python
a = np.exp(2j * np.pi / 3)
A = np.array([[1, 1, 1], [1, a**2, a], [1, a, a**2]])     # phases = A @ (zero, positive, negative)

def fault(kind, bus, zf=0, V=1.0):
    """Zero, positive and negative sequence of the current into the fault."""
    z1, z2, z0 = (Z[bus-1, bus-1] for Z in (Z1, Z2, Z0))
    if kind == "three phases":
        return np.array([0, V / (z1 + zf), 0])
    if kind == "two phases":
        i = V / (z1 + z2 + zf)
        return np.array([0, i, -i])
    zg = z0 + 3 * zf
    if kind == "one phase to ground":
        return np.full(3, V / (z1 + z2 + zg))
    if kind == "two phases to ground":
        i = V / (z1 + z2 * zg / (z2 + zg))
        return np.array([-i * z2, i * (z2 + zg), -i * zg]) / (z2 + zg)
    raise ValueError(kind)

kinds = ["three phases", "one phase to ground", "two phases", "two phases to ground"]
for kind in kinds:
    ia, ib, ic = A @ fault(kind, 3)
    print(f"{kind:21} a {abs(ia):.3f}   b {abs(ib):.3f}   c {abs(ic):.3f}   ground {abs(ia + ib + ic):.3f} pu")
```

```text
three phases          a 5.130   b 5.130   c 5.130   ground 0.000 pu
one phase to ground   a 4.934   b 0.000   c 0.000   ground 4.934 pu
two phases            a 0.000   b 4.443   c 4.443   ground 0.000 pu
two phases to ground  a 0.000   b 5.038   c 5.038   ground 4.752 pu
```

With $Z_1 = Z_2$ and no fault impedance, the current of a fault between two phases is always $\sqrt{3}/2 = 87\ \%$ of that of three phases.

## Which fault is the worst?

Not always the one of three phases:

```python
print("bus   three phases   one phase to ground   Z0/Z1")
for bus in range(1, n + 1):
    three, one = (abs(A @ fault(kind, bus)).max() for kind in kinds[:2])
    print(f"{bus:3} {three:14.2f} {one:21.2f} {(Z0[bus-1, bus-1] / Z1[bus-1, bus-1]).real:7.2f}")
```

```text
bus   three phases   one phase to ground   Z0/Z1
  1           8.57                 10.59    0.43
  2           6.35                  7.58    0.52
  3           5.13                  4.93    1.12
  4           5.94                  6.98    0.55
  5           7.11                  7.12    0.99
```

One phase to ground gives $3V/(2Z_1 + Z_0)$, which is more than $V/Z_1$ as soon as $Z_0 < Z_1$. That is so close to generators and transformers with a grounded neutral. Further along
the lines, whose $X_0$ is about three times $X_1$, the three-phase fault is the largest. Grounding a neutral through a reactor raises $Z_0$, which is a reason to do it.

## Voltages in the whole network

A current $I$ drawn at bus $k$ lowers the voltage at bus $i$ by $Z_{ik} I$, in each sequence. A star-delta transformer also turns the positive sequence by 30°, and the
negative sequence by 30° **the other way**. With Dyn11 the star side leads the delta side, so buses 1 and 5 are 30° behind the others:

```python
lead = np.radians([-30, 0, 0, 0, -30])

def voltages(kind, bus, zf=0, V=1.0):
    i0, i1, i2 = fault(kind, bus, zf, V)
    turn = np.exp(1j * (lead - lead[bus-1]))
    sequence = np.array([-Z0[:, bus-1] * i0, (V - Z1[:, bus-1] * i1) * turn, -Z2[:, bus-1] * i2 / turn])
    return A @ sequence

print("bus   phase a   phase b   phase c")
for bus, v in enumerate(abs(voltages("one phase to ground", 3)).T, 1):
    print(f"{bus:3} {v[0]:9.3f} {v[1]:9.3f} {v[2]:9.3f}")
```

```text
bus   phase a   phase b   phase c
  1     0.802     0.802     1.000
  2     0.451     0.938     0.938
  3     0.000     1.020     1.020
  4     0.446     0.937     0.937
  5     0.792     0.792     1.000
```

Phase a is on the ground at bus 3, but at the generators, on the other side of the transformers, *two* phases sag and the third keeps its full voltage. Leave the turn out, and the
result shows one deep sag there that no measurement will ever find. The [short-circuit calculator](/engineer/short-circuit) has this network as its example, with the
currents in every line, and gives the same numbers.

## By the standard: IEC 60909

For switchgear and protection in most of the world, the numbers must follow IEC 60909. The idea is the same, but the voltage before the fault is $c\,U_n$, with
$c = 1.1$ for the largest currents above 1 kV, and transformers get a correction factor. pandapower does it, here for 110/20 kV with a 10 km cable:

```python
import warnings
warnings.filterwarnings("ignore", category=FutureWarning)
import pandapower as pp
import pandapower.shortcircuit as sc

net = pp.create_empty_network()
hv, mv, end = (pp.create_bus(net, vn_kv=v) for v in (110, 20, 20))
pp.create_ext_grid(net, hv, s_sc_max_mva=1000, rx_max=0.1)
pp.create_transformer(net, hv, mv, "25 MVA 110/20 kV")
pp.create_line(net, mv, end, length_km=10, std_type="NA2XS2Y 1x240 RM/25 12/20 kV")
sc.calc_sc(net, fault="3ph", case="max")
print("pandapower:", net.res_bus_sc.ikss_ka[[mv, end]].round(3).tolist(), "kA")
```

```text
pandapower: [5.496, 3.455] kA
```

By hand, in ohm at 20 kV:

$$
Z_\text{grid} = \frac{c\,U_n^2}{S_k''}, \qquad K_T = \frac{0.95\,c}{1 + 0.6\,x_T}, \qquad I_k'' = \frac{c\,U_n}{\sqrt{3}\,|Z_\text{grid} + K_T Z_T + Z_\text{line}|}
$$

```python
c, Un = 1.1, 20
x = c * Un**2 / 1000 / np.hypot(1, 0.1)                   # 1000 MVA, with R/X = 0.1
grid = complex(0.1 * x, x)

t, line = net.trafo.iloc[0], net.line.iloc[0]
rt = t.vkr_percent / 100
xt = np.sqrt((t.vk_percent / 100)**2 - rt**2)
transformer = complex(rt, xt) * Un**2 / t.sn_mva
KT = 0.95 * c / (1 + 0.6 * xt)
cable = complex(line.r_ohm_per_km, line.x_ohm_per_km) * line.length_km

by_standard = [c * Un / np.sqrt(3) / abs(z) for z in (grid + KT * transformer, grid + KT * transformer + cable)]
classical = [Un / np.sqrt(3) / abs(z) for z in (grid / c + transformer, grid / c + transformer + cable)]
print(f"IEC 60909 by hand: {np.round(by_standard, 3).tolist()} kA, with KT = {KT:.3f}")
print(f"classical, 1 pu before the fault: {np.round(classical, 3).tolist()} kA")
```

```text
IEC 60909 by hand: [5.496, 3.455] kA, with KT = 0.975
classical, 1 pu before the fault: [4.979, 3.135] kA
```

The classical method of the first part is 9 to 10 % lower here, which is mostly the factor $c$. Use it to learn and to estimate. For equipment, use the standard: it also has the smallest currents
(for protection that must still trip), the peak current, the contribution of motors and that of converters, which is limited by their electronics.

## Next

- Other networks, other vector groups and every step: [the short-circuit calculator](/engineer/short-circuit).
- What the three sequences are: [three-phase power](/learn/power-flow-fundamentals/three-phase), with a figure that takes any unbalance apart.
- The zero-sequence impedance of a line from its tower: [line impedance in Python](/learn/guides/line-parameters-python).
- To practise with new numbers: [short circuits](/learn/practice/short-circuit) and [earth faults](/learn/practice/ground-fault).

::tool[Solve the four faults of your own network]{href="/engineer/short-circuit"}
