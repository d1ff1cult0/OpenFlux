# Read the IEEE test cases in Common Data Format (CDF)

The IEEE 14, 30, 57, 118 and 300-bus systems are published by the
[University of Washington](https://labs.ece.uw.edu/pstca/) as text files such as `ieee14cdf.txt`. They are in the IEEE Common Data Format
of 1973, with a fixed column for every field. This page reads them, solves them, compares the answer with the solution inside the file, and
converts them to MATPOWER and PSS/E.

Without Python: save the file and choose it on the converter page. It works in your browser, and the file is not uploaded.

::tool[Convert a CDF file in the browser]{href="/engineer/convert"}

## In Python

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
```

```python
import urllib.request
import warnings
import openflux

warnings.simplefilter("ignore")   # the notes on each file are in net.notes

nets = {}
for n in (14, 30, 57, 118, 300):
    name = f"ieee{n}cdf.txt"
    urllib.request.urlretrieve(f"https://labs.ece.uw.edu/pstca/pf{n}/{name}", name)
    nets[n] = openflux.load(name)
    print(nets[n])
```

```text
<openflux.Network 'IEEE 14 Bus Test Case': 14 buses, 20 branches, 5 generators, 11 loads, 1 shunts>
<openflux.Network 'IEEE 30 Bus Test Case': 30 buses, 41 branches, 6 generators, 21 loads, 2 shunts>
<openflux.Network 'IEEE 57 Bus Test Case': 57 buses, 80 branches, 7 generators, 42 loads, 3 shunts>
<openflux.Network 'IEEE 118 Bus Test Case': 118 buses, 186 branches, 54 generators, 91 loads, 14 shunts>
<openflux.Network 'IEEE 300-BUS TEST SYSTEM': 300 buses, 411 branches, 69 generators, 198 loads, 29 shunts>
```

OpenFlux knows the format by its content, so the extension can also be `.cdf` or something else.

## Compared with the solution in the file

Every bus in a CDF file has its final voltage and angle, as solved when the file was made. OpenFlux starts the iteration there, and they are
in `net.to_dict()`:

```python
import numpy as np

def compare(net, **options):
    result = openflux.solve(net, **options)
    stored = net.to_dict()["buses"]
    dv = np.abs(result.buses["vm_pu"] - [b["vm_pu"] for b in stored])
    da = np.abs(result.buses["va_deg"] - [b["va_deg"] for b in stored])
    v, a = dv.argmax(), da.argmax()
    ids = result.buses["id"]
    print(f"{len(ids):4} buses: {dv[v]:.4f} pu at bus {ids[v]}, {da[a]:.2f} degrees at bus {ids[a]}, "
          f"median {np.median(dv):.4f} pu")

for net in nets.values():
    compare(net, enforce_q_limits=True)
```

```text
  14 buses: 0.0013 pu at bus 4, 0.02 degrees at bus 4, median 0.0001 pu
  30 buses: 0.0006 pu at bus 16, 0.43 degrees at bus 3, median 0.0002 pu
  57 buses: 0.0098 pu at bus 46, 0.77 degrees at bus 46, median 0.0002 pu
 118 buses: 0.0175 pu at bus 30, 0.31 degrees at bus 1, median 0.0001 pu
 300 buses: 0.0003 pu at bus 9533, 0.04 degrees at bus 9533, median 0.0000 pu
```

The files give voltages with three or four decimals, so up to 0.0005 pu is rounding. The angles of the 30-bus file differ by up to 0.43 degrees at
nearly every bus, while its voltages agree. The 300-bus file, the largest, agrees best.

Two voltages stand out. The 57-bus file says 1.050 pu at bus 46, and the 118-bus file 0.968 pu at bus 30. A power flow of the data in
the same files gives another voltage there, with every other bus within about 0.001 pu:

```python
for n, bus in ((57, 46), (118, 30)):
    result = openflux.solve(nets[n], enforce_q_limits=True)
    k = list(result.buses["id"]).index(bus)
    print(n, bus, "file", nets[n].to_dict()["buses"][k]["vm_pu"], "solved", result.buses["vm_pu"][k].round(3))
```

```text
57 46 file 1.05 solved 1.06
118 30 file 0.968 solved 0.986
```

If your own program gives the solved values, it is not wrong: PYPOWER finds them too.

## The lost phase shift of the 300-bus system

The 300-bus file has one phase shifter, between buses 196 and 2040, at -11.4 degrees. In MATPOWER's `case300.m`, which says that it
was converted from this file, that branch has an angle of 0. Read both and put the angle back:

```python
url = "https://raw.githubusercontent.com/MATPOWER/matpower/master/data/case300.m"
text = urllib.request.urlopen(url).read().decode()

def to_the_file(net):
    v, stored = openflux.solve(net).buses, nets[300].to_dict()["buses"]
    return (np.abs(v["vm_pu"] - [b["vm_pu"] for b in stored]).max(),
            np.abs(v["va_deg"] - [b["va_deg"] for b in stored]).max())

case300 = openflux.Network.from_matpower(text)
document = case300.to_dict()
for branch in document["branches"]:
    if (branch["from"], branch["to"]) == (196, 2040):
        print("angle in case300.m:", branch.get("phase_shift_deg", 0.0))
        branch["phase_shift_deg"] = -11.4
        branch["kind"] = "transformer"

for name, net in (("CDF file", nets[300]), ("case300.m", case300),
                  ("case300.m with the angle", openflux.Network.from_dict(document))):
    print("{:25} {:.4f} pu, {:.2f} degrees".format(name, *to_the_file(net)))
```

```text
angle in case300.m: 0.0
CDF file                  0.0003 pu, 0.04 degrees
case300.m                 0.0085 pu, 9.76 degrees
case300.m with the angle  0.0003 pu, 0.04 degrees
```

With that one number the MATPOWER case has the published solution at all 300 buses. It is no typing error: the converter `cdf2mpc`
of MATPOWER writes an angle of 0 for every branch, with the comment that a phase shifter cannot be modelled. Its power flow does
model them, as the last line shows. Without it, bus 2040 is almost 10 degrees off,
and the voltages of 18 buses differ by 0.001 to 0.009 pu. PYPOWER has the same angle of 0. The version of
[PGLib-OPF](https://openflux.eu/engineer/networks/pglib_case300_ieee) does have the angle. If you compare results on "the IEEE 300-bus system", say which
file you used.

The `case30` of MATPOWER and PYPOWER is another thing again: it is a 30-bus network from a paper of Alsac and Stott with other
data, not the one of `ieee30cdf.txt`. MATPOWER has that one as `case_ieee30`.

## To MATPOWER or PSS/E

```python
nets[14].save("ieee14.m")
nets[14].save("ieee14.raw")
for case in ("ieee14cdf.txt", "ieee14.m", "ieee14.raw"):
    print(case, openflux.solve(openflux.load(case)).buses["vm_pu"].round(4)[[3, 8, 13]])
```

```text
ieee14cdf.txt [1.0177 1.0559 1.0355]
ieee14.m [1.0177 1.0559 1.0355]
ieee14.raw [1.0177 1.0559 1.0355]
```

With the [command](/engineer/install) it is `openflux convert`, with `ieee14cdf.txt -o ieee14.m` behind it.

## What to know about the format

| In the file | In the network |
|:--|:--|
| Bus types 0 and 1 | Load bus. A generation there is a fixed injection |
| Bus types 2 and 3 | Holds the desired voltage; 3 is the slack bus |
| Shunt conductance and susceptance | Per unit on the base of the case. The 0.19 at bus 9 of the 14-bus system is 19 MVAr |
| Tap bus and turns ratio | The ratio is on the side of the first bus, as in MATPOWER. 0 means a line |
| Taps that control a voltage or flow | Held at their final value; a note names them |
| Base kV | Often 0, as in the 14-bus file. A per-unit power flow does not need it, a current in ampere does |
| Ratings | Often 0, so there is no loading in percent |
| Costs and voltage limits | Not in the format |

If you write your own reader: numbers can touch (`0.90431.10435` in the 300-bus file) and fields can be empty, so
splitting a line at its blanks can put a value in the wrong field without an error. Read the columns. And do not trust the
number of items in a header: the 118-bus file says 57.

How the versions of MATPOWER, PGLib-OPF and pandapower differ from these files is in
[Which IEEE 118-bus system?](/learn/guides/ieee-test-case-versions) For which generator voltages belong to which version of the 14-bus system, see
[IEEE 14-bus system](/learn/guides/ieee-14-bus). How every field is translated is in the
[format description](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/formats.md#ieee-cdf-import).
