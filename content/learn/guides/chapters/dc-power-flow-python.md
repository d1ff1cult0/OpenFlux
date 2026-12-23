# DC power flow in Python, and how far it is from AC

A DC power flow is one linear equation, so it takes ten lines of Python. This guide writes one, and then
measures its error on networks of 14 to 2,383 buses. Papers often say that it is
[wrong by a few percent](https://arxiv.org/abs/1209.3733). That is true for some networks and some ways to
average: the same result can be called 6 % or 34 % off. Most of the error comes from the missing losses,
and that part can be repaired.

## The equation

Take the AC equation for the active power through a line ([the lesson](/learn/power-flow-fundamentals/power-flow) has it), and assume that every voltage is 1 pu, that
resistance is zero, and that angles are small enough for $\sin\delta \approx \delta$. What is left is

$$
P_{ij} = \frac{\delta_i - \delta_j}{x_{ij}}, \qquad P = B\,\delta .
$$

There is no reactive power, there are no losses, and there is nothing to iterate. To see the matrix of a small
exercise, use [Load flow, step by step](/engineer/newton-raphson) and choose *DC*.

```sh
pip install openflux-engine scipy --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.10.0
curl -O https://openflux.eu/cases/pglib_case14_ieee.m
curl -O https://openflux.eu/cases/pglib_case118_ieee.m
curl -O https://openflux.eu/cases/pglib_case793_goc.m
curl -O https://openflux.eu/cases/pglib_case1354_pegase.m
curl -O https://openflux.eu/cases/pglib_case2383wp_k.m
```

```python
import warnings

import numpy as np
import openflux
from scipy.sparse import csr_array
from scipy.sparse.linalg import spsolve

warnings.filterwarnings("ignore", message=".*only rating A is kept")

def in_service(elements):
    return [e for e in elements if e.get("in_service", True)]

def dc_power_flow(case):
    """Angles in degrees, and the flow in MW of every branch in service."""
    number = {bus["id"]: i for i, bus in enumerate(case["buses"])}
    P = np.zeros(len(number))
    for gen in in_service(case["generators"]):
        P[number[gen["bus"]]] += gen["p_mw"] / case["base_mva"]
    for load in in_service(case["loads"]):
        P[number[load["bus"]]] -= load["p_mw"] / case["base_mva"]
    for shunt in in_service(case["shunts"]):
        P[number[shunt["bus"]]] -= shunt["g_mw"] / case["base_mva"]

    lines = in_service(case["branches"])
    start = np.array([number[line["from"]] for line in lines])
    end = np.array([number[line["to"]] for line in lines])
    b = 1 / np.array([line["x_pu"] * line.get("tap_ratio", 1) for line in lines])
    shift = np.radians([line.get("phase_shift_deg", 0) for line in lines])

    # A has 1 where a line starts and -1 where it ends.
    k = np.arange(len(lines))
    A = csr_array((np.r_[np.ones(len(k)), -np.ones(len(k))], (np.r_[k, k], np.r_[start, end])), shape=(len(k), len(P)))
    free = np.array([bus["kind"] != "slack" for bus in case["buses"]])
    weighted = A * b[:, None]
    delta = np.zeros(len(P))
    delta[free] = spsolve((A.T @ weighted).tocsc()[free][:, free], (P + weighted.T @ shift)[free])
    return np.degrees(delta), b * (A @ delta - shift) * case["base_mva"]
```

It gives the same as the solver of OpenFlux, which is [checked against PYPOWER](/trust/validation):

```python
network = openflux.load("pglib_case1354_pegase.m")
angles, flows = dc_power_flow(network.to_dict())
result = openflux.solve(network, "dc")
print(f"largest difference {abs(angles - result.buses['va_deg']).max():.0e} degrees, "
      f"{abs(flows - result.branches['p_from_mw']).max():.0e} MW")
```

```text
largest difference 1e-12 degrees, 6e-11 MW
```

## Against the AC power flow

An AC line has two flows, because it has losses. The DC flow is compared with the one halfway. Three
ways to express the same error:

- **weighted**: all errors together, as a share of all flows together;
- **mean of ratios**: the error of each line as a share of its own flow, averaged;
- **of rating**: the error of each line as a share of what the line can carry, averaged, with the largest.

```python
def compare(network, dc_network=None):
    ac = openflux.solve(network)
    dc = openflux.solve(dc_network or network, "dc")
    into, out = ac.branches["p_from_mw"], ac.branches["p_to_mw"]
    flow = (into - out) / 2
    error = abs(dc.branches["p_from_mw"] - flow)
    rating = np.array([line.get("rate_a_mva") or np.nan for line in network.to_dict()["branches"]])
    used = abs(flow) > 0
    return (100 * error.sum() / abs(flow).sum(), 100 * np.mean(error[used] / abs(flow[used])),
            100 * np.nanmean(error / rating), 100 * np.nanmax(error / rating))

names = ["case14_ieee", "case118_ieee", "case793_goc", "case1354_pegase", "case2383wp_k"]
networks = {name: openflux.load(f"pglib_{name}.m") for name in names}
print(f"{'':16} weighted  mean of ratios  of rating  largest")
for name, network in networks.items():
    weighted, ratios, rated, largest = compare(network)
    print(f"{name:16} {weighted:6.1f} % {ratios:13.0f} % {rated:8.1f} % {largest:6.0f} %")
```

```text
                 weighted  mean of ratios  of rating  largest
case14_ieee         4.0 %            10 %      0.7 %      3 %
case118_ieee        6.7 %             9 %      1.7 %     17 %
case793_goc        23.8 %            74 %      5.9 %     70 %
case1354_pegase     5.5 %            34 %      1.2 %     31 %
case2383wp_k        6.7 %            28 %      1.2 %     24 %
```

The mean of ratios is large because of lines that carry almost nothing: 3 MW instead of 1 MW is an error of
200 %, and harmless. It says little about the method, so check which measure a paper uses. The weighted error is
the fairest summary. For a decision about one line, look at its error as a share of its rating, and at the
largest rather than the average.

## Where the error is

```python
for name, network in networks.items():
    case = network.to_dict()
    slack = next(bus["id"] for bus in case["buses"] if bus["kind"] == "slack")
    ac, dc = openflux.solve(network), openflux.solve(network, "dc")
    flow = (ac.branches["p_from_mw"] - ac.branches["p_to_mw"]) / 2
    worst = np.argmax(abs(dc.branches["p_from_mw"] - flow))
    line = case["branches"][worst]
    print(f"{name:16} slack at {slack}; worst line {line['from']}-{line['to']}: "
          f"{flow[worst]:.0f} MW, by DC {dc.branches['p_from_mw'][worst]:.0f} MW")
```

```text
case14_ieee      slack at 1; worst line 1-2: 166 MW, by DC 157 MW
case118_ieee     slack at 69; worst line 68-69: -751 MW, by DC -641 MW
case793_goc      slack at 223; worst line 223-224: 988 MW, by DC 765 MW
case1354_pegase  slack at 4231; worst line 7988-4231: -938 MW, by DC -562 MW
case2383wp_k     slack at 18; worst line 20-18: -1036 MW, by DC -878 MW
```

The worst line is at the slack bus every time. In an AC power flow that bus delivers all losses on top of what
is planned; in a DC power flow there are none, so the lines around it carry too little. This is an error of the
bookkeeping, not of the linear equation, and you can repair it.

If you know roughly how large the losses are, scale all loads up by them. If you have one AC solution, put
the losses of every line at its two ends, and use them for all the DC power flows after it:

```python
def with_losses(network, per_line):
    ac = openflux.solve(network)
    losses = ac.branches["p_from_mw"] + ac.branches["p_to_mw"]
    case = network.to_dict()
    if per_line:
        for line, loss in zip(case["branches"], losses):
            case["loads"] += [{"bus": line[end], "p_mw": loss / 2, "q_mvar": 0} for end in ("from", "to")]
    else:
        total = sum(load["p_mw"] for load in in_service(case["loads"]))
        for load in case["loads"]:
            load["p_mw"] *= 1 + losses.sum() / total
    return openflux.Network.from_dict(case)

print(f"{'weighted error':16} as it is  loads scaled  losses per line")
for name, network in networks.items():
    errors = [compare(network, dc)[0] for dc in (None, with_losses(network, False), with_losses(network, True))]
    print(f"{name:16} {errors[0]:6.1f} % {errors[1]:11.1f} % {errors[2]:14.1f} %")
```

```text
weighted error   as it is  loads scaled  losses per line
case14_ieee         4.0 %         4.8 %            2.6 %
case118_ieee        6.7 %         5.9 %            2.9 %
case793_goc        23.8 %        17.5 %            4.8 %
case1354_pegase     5.5 %         1.9 %            1.0 %
case2383wp_k        6.7 %         5.0 %            3.4 %
```

The last column uses the losses of the same case, so it is the best that this repair can do; with the losses of
another hour it gains less. Scaling the loads makes the 14-bus network worse: more than half of its losses are in the
two lines at the slack bus, and not near the loads.

## Does it find the overloads?

A line is overloaded by its current, and that has a reactive part, which a DC power flow does not know. Take the
lines above their rating in the AC power flow, and look which ones DC finds:

```python
print(f"{'overloaded lines':16}  AC  found by DC  false alarms  with losses: found  false alarms")
for name, network in networks.items():
    ac = openflux.solve(network).branches["loading_percent"] > 100
    row = []
    for dc_network in (network, with_losses(network, True)):
        dc = openflux.solve(dc_network, "dc").branches["loading_percent"] > 100
        row += [(ac & dc).sum(), (dc & ~ac).sum()]
    print(f"{name:16} {ac.sum():3d} {row[0]:12d} {row[1]:12d} {row[2]:19d} {row[3]:13d}")
```

```text
overloaded lines  AC  found by DC  false alarms  with losses: found  false alarms
case14_ieee        0            0            0                   0             0
case118_ieee      10            6            0                   9             0
case793_goc       20           20           17                  18             5
case1354_pegase    6            4            0                   4             0
case2383wp_k      17            5            0                  14             1
```

As it is, DC finds 35 of the 53 overloads, and gives 17 false alarms in the 793-bus network. With the losses of
every line it finds 45, with 6 false alarms. Of the 8 it still misses, 6 are less than
5 % above their rating.

## When to use it

- **Many cases, or an optimisation.** One linear equation can be solved thousands of times per second and fits in a
  linear program. [PTDF and LODF](/learn/guides/ptdf-lodf-python) are the same equation written as factors.
- **With losses.** Take them from one AC power flow, or estimate a few percent of the load. Without them, distrust
  the lines around the slack bus first.
- **As a first filter.** Use a lower limit than the rating, such as 90 %, and check what is left with AC.
- **Not for voltages**, reactive power or lines that are close to their limit. An AC power flow of these networks takes
  milliseconds too: `openflux.solve(network)`.

These numbers are for five published networks at one operating point each. For your own, run `compare(network)`.

::tool[Compare DC and AC outages of the 118-bus network in the browser]{href="/engineer/lab?case=pglib_case118_ieee&experiment=n-1&method=dc&balance=1&run=1"}
