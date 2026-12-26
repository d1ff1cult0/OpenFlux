# Open a PSS/E RAW file without PSS/E and convert it to MATPOWER

A `.raw` file is text, so it can be read without a PSS/E licence. OpenFlux reads versions
29 to 35, solves the power flow and writes a MATPOWER case. The quickest way is the
converter page. It works in your browser: the file is not uploaded.

::tool[Convert a RAW file in the browser]{href="/engineer/convert"}

The version is the third number on the first line of the file:

```text
0,    100.00, 33, 0, 1, 60.00
```

Here 100 is the system base in MVA and 33 the version. Old files often have only two numbers there and
the version in the comment behind them (`/ PSS/E-29.3`), which is read as well. Other versions are
refused with a message; if you can, have the file saved again as version 33.

## With the command

The example is a small test network from PowerModels.jl with a three-winding transformer.
The program is on the [release page](https://github.com/d1ff1cult0/OpenFlux/releases/latest).

```sh
curl -O https://raw.githubusercontent.com/lanl-ansi/PowerModels.jl/a4dc996/test/data/pti/three_winding_mag_test.raw
openflux convert three_winding_mag_test.raw -o three_winding.m
```

```text
note: three_winding_mag_test.raw: three-winding transformers become three branches to an added bus: 1001 to 1002 to 1003 ('1') at bus 1004
note: three_winding_mag_test.raw: magnetizing admittances become shunts at the first winding's bus, which stay when the transformer is taken out: 1001 to 1002 to 1003 ('1')
```

The notes also stand in the comment at the top of the MATPOWER file. `openflux solve
mygrid.raw` solves a RAW file directly.

## In Python

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.20.0
```

```python
import openflux

net = openflux.load("three_winding_mag_test.raw")   # also warns about each note
print(net)
print(len(net.notes), "notes")

net.save("three_winding.m")
result = openflux.solve(net)
print(result.buses["id"], result.buses["vm_pu"].round(4))
```

```text
<openflux.Network 'three_winding_mag_test': 4 buses, 3 branches, 2 generators, 1 loads, 1 shunts>
2 notes
[1001 1002 1003 1004] [1.0965 1.     1.     0.9979]
```

The file has three buses. Bus 1004 is the star point of the three-winding transformer,
which the import adds.

## What is exact and what is approximate

| In the RAW file | In the network |
|:--|:--|
| Buses, constant-power loads, fixed shunts, generators, two-winding transformers | Same model |
| Constant-admittance loads | Shunts, exact |
| Three-winding transformer | Star bus and three branches; note |
| Constant-current loads | Same model |
| Switched shunt | Fixed at its initial value `BINIT`; note if it is not locked |
| Line shunts, magnetizing admittance | Bus shunts, which stay if the branch is taken out; note |
| Generator that regulates another bus | Holds its own bus; note |
| Generator at a bus of type 1 | Out of service, as in PSS/E; note |
| Generator with `QT` equal to `QB` | Holds its voltage unless the limits are enforced; note |
| Tap and phase control, impedance correction tables | Ratio and angle stay as in the file; note |
| Areas, zones and the identifiers of loads, machines and circuits | Kept, also if you save a RAW file again; owners, machine data and names of areas are not |
| Ratings A, B and C | Kept. Loadings are percentages of A; an N-1 screening can use B or C after an outage |
| Ratings that are currents (`XFRRAT` or `NXFRAT` above 0) | The same number in MVA; note. Choose loading from the current for the same percentages |
| Two-terminal DC line | Fixed loads at both ends, at the scheduled power; note |
| VSC and multi-terminal DC, FACTS, induction machines | Left out; note |

A file that is cut off, for example by an incomplete download, gets a note too.

Nothing is left out silently: read the notes before you use the result. In a network
with controls that move, the voltages can differ from the solved case in PSS/E.

The MATPOWER file has more limits of its own. It has one load and one shunt per bus, so
elements at the same bus are added up, and elements out of service are dropped. It
contains no costs or angle limits, so it is a case for power flow, not
for optimal power flow.

## Check the result

A RAW file that was saved from a solved case holds the solved voltages. Compare them with your
solution. A large difference has two usual causes. PSS/E applies the reactive limits of generators in most studies, and OpenFlux does so only with
`openflux.solve(net, enforce_q_limits=True)`. The other cause is an approximation in the notes. For a 24-bus file
from the same source:

```sh
curl -O https://raw.githubusercontent.com/lanl-ansi/PowerModels.jl/a4dc996/test/data/pti/case24.raw
```

```python
solved_case = openflux.load("case24.raw")
stored = [bus["vm_pu"] for bus in solved_case.to_dict()["buses"]]
difference = abs(openflux.solve(solved_case).buses["vm_pu"] - stored).max()
print(f"{difference:.0e} pu largest difference, notes: {len(solved_case.notes)}")
```

```text
7e-06 pu largest difference, notes: 0
```

OpenFlux has been tested against PowerModels.jl on RAW files, not against PSS/E itself,
which was not available. How every field is translated is in the
[format description](https://github.com/d1ff1cult0/OpenFlux/blob/main/spec/formats.md#psse-raw-import).

To work with the network further, import the `.raw` file in the
[Grid workbench](/engineer/grid) or the [Simulation lab](/engineer/lab), or read
[how a MATPOWER case is run without MATLAB](/learn/guides/matpower-without-matlab). The
branch model with its tap ratio is explained in
[Lines, transformers and the admittance matrix](/learn/power-flow-fundamentals/network-model).

The other way round, from MATPOWER to PSS/E, is in
[Convert a MATPOWER case to a PSS/E RAW file](/learn/guides/matpower-to-psse). For a pandapower net from a RAW file, see
[PSS/E RAW to pandapower](/learn/guides/psse-raw-to-pandapower), and for a picture
[a single-line diagram from a RAW file](/learn/guides/draw-network-python).

PSS/E is a product of Siemens, which has no part in OpenFlux.
