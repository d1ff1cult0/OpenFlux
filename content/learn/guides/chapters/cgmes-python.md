# Open a CIM (CGMES) model in Python or the browser, and convert it to PSS/E

Grid operators in Europe exchange network models as CGMES: a set of XML files in the Common Information Model (CIM). pandapower reads them. With
OpenFlux you can then check the result, study it, open it in the browser and save it as a PSS/E or MATPOWER file. You need no licence for any
of these programs.

```sh
pip install "pandapower==3.5.6" lxml
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.22.0
```

The example is SmallGrid, one of the CGMES 2.4.15 test configurations, from the tutorials of pandapower:

```python
import urllib.request

source = "https://raw.githubusercontent.com/e2nIEE/pandapower/v3.5.6/tutorials/example_cim/CGMES_v2.4.15_SmallGridTestConfiguration_"
for name in ("BaseCase_Complete", "Boundary"):
    urllib.request.urlretrieve(f"{source}{name}_v3.0.0.zip", f"{name}.zip")
```

## Which files you need

```python
import zipfile

for name in ("BaseCase_Complete", "Boundary"):
    for file in zipfile.ZipFile(f"{name}.zip").namelist():
        print(name, file.removeprefix("SmallGridTestConfiguration_"))
```

```text
BaseCase_Complete BC_DL_v3.0.0.xml
BaseCase_Complete BC_EQ_v3.0.0.xml
BaseCase_Complete BC_GL_v3.0.0.xml
BaseCase_Complete BC_SSH_v3.0.0.xml
BaseCase_Complete BC_SV_v3.0.0.xml
BaseCase_Complete BC_TP_v3.0.0.xml
Boundary EQ_BD_v3.0.0.xml
Boundary TP_BD_v3.0.0.xml
```

| Profile | What is in it |
|:--|:--|
| EQ | Equipment: lines, transformers, limits |
| SSH | The state that was put in: loads, generation, switches, taps |
| TP | Topology: what is connected to what |
| SV | The solved state: voltages, angles and flows |
| DL, GL | Diagram and geographical coordinates, optional |
| EQ_BD, TP_BD | The boundary: the points where the model meets its neighbours |

The boundary often comes as a separate file. Do not leave it out: see [below](#when-it-goes-wrong).

## Convert and solve

```python
import logging
import warnings
import pandapower as pp
from openflux.pandapower import runpp
from pandapower.converter.cim import from_cim

warnings.simplefilter("ignore")
logging.disable(logging.CRITICAL)

net = from_cim.from_cim(file_list=["BaseCase_Complete.zip", "Boundary.zip"])
result = runpp(net)
result.write_to(net)            # fills net.res_bus, net.res_line and so on

print(len(net.bus), "buses,", len(net.line), "lines,", len(net.trafo), "transformers,", len(net.gen), "generators")
print(f"lowest voltage {net.res_bus.vm_pu.min():.4f} pu, load {net.res_load.p_mw.sum():.0f} MW")
```

```text
118 buses, 176 lines, 10 transformers, 19 generators
lowest voltage 0.9287 pu, load 4032 MW
```

`from_cim` is a module with a function of the same name, so you write it twice. For CGMES 3.0 files add `cgmes_version="3.0"`.

## Check it against the model itself

The SV file holds the voltages that the sender calculated. That makes a test that few other formats offer. The voltages are in kV, by the
identifier of the node, and pandapower keeps that identifier in `net.bus.origin_id`:

```python
import xml.etree.ElementTree as ET

def solved_voltages(path):
    """Voltage (kV) and angle (degrees) by node, from the SV profile in a CGMES 2.4.15 zip file."""
    cim, rdf = "{http://iec.ch/TC57/2013/CIM-schema-cim16#}", "{http://www.w3.org/1999/02/22-rdf-syntax-ns#}"
    with zipfile.ZipFile(path) as files:
        name = next(n for n in files.namelist() if "_SV_" in n)
        root = ET.parse(files.open(name)).getroot()
    out = {}
    for v in root.iter(cim + "SvVoltage"):
        node = v.find(cim + "SvVoltage.TopologicalNode").get(rdf + "resource").lstrip("#")
        out[node] = float(v.find(cim + "SvVoltage.v").text), float(v.find(cim + "SvVoltage.angle").text)
    return out

stored = solved_voltages("BaseCase_Complete.zip")
kv = net.bus.origin_id.map(lambda node: stored[node][0])
degrees = net.bus.origin_id.map(lambda node: stored[node][1])
print(f"voltage: at most {(net.res_bus.vm_pu - kv / net.bus.vn_kv).abs().max():.5f} pu apart")
print(f"angle:   at most {(net.res_bus.va_degree - degrees).abs().max():.3f} degrees apart")
```

```text
voltage: at most 0.00014 pu apart
angle:   at most 0.007 degrees apart
```

That is as good as equal, for all buses. Do this for every model you receive. A difference of a few percent means that the conversion, a tap position or a
set point is not what the sender had.

## Save it for another program

OpenFlux reads the JSON file of pandapower and writes the other formats:

```python
import openflux

pp.to_json(net, "smallgrid.json")
case = openflux.load("smallgrid.json")
for note in case.notes:
    print("-", note)

for file in ("smallgrid.raw", "smallgrid.m"):       # PSS/E version 33, MATPOWER
    case.save(file)
    again = openflux.solve(openflux.load(file))
    print(file, again.status, f"lowest voltage {min(again.buses['vm_pu']):.4f} pu")
```

```text
- 118 buses without a voltage limit in the net, for which studies use 0.9 to 1.1 pu
- 3 other elements are in the list of loads: storage, wards, motors, loads per phase, or static generators at a bus with a voltage set point
smallgrid.raw converged lowest voltage 0.9287 pu
smallgrid.m converged lowest voltage 0.9287 pu
```

Read the notes: they name what the other format cannot hold. This route goes one way. A CGMES model has names, containers and limits that a RAW
file has no place for, and nothing here writes CGMES.

`smallgrid.json` also opens in the [Grid workbench](https://openflux.eu/engineer/grid), where you can click through the network, take lines out of
service and change loads. The file stays on your computer.

## When it goes wrong

**Without the boundary** the conversion gives no error, but the lines to the neighbours end nowhere:

```python
half = from_cim.from_cim(file_list=["BaseCase_Complete.zip"])
print(half.line[["from_bus", "to_bus"]].isna().any(axis=1).sum(), "lines without a bus at one end")
try:
    pp.runpp(half)
except IndexError as error:
    print("runpp:", str(error)[:60], "...")
```

```text
3 lines without a bus at one end
runpp: only integers, slices (`:`), ellipsis (`...`), numpy.newaxis ...
```

An `IndexError` from `runpp` on a converted model is nearly always this. Add the boundary files that belong to the model, of the same version.

**Tap tables.** In CGMES a phase shifter can have a table with a ratio, an angle and an impedance for every position. pandapower keeps it in
`net.trafo_characteristic_table`, and the present position counts. If the table has no row for that position, pandapower calculates with a ratio
and a short-circuit voltage of 1 without a message. The Grid workbench refuses such a file and names the transformer. In Python,
`openflux.load` of version 0.22.0 does not read tap tables yet; the next version does.

**It does not converge.** Large models need a good start. `runpp` begins with the angles of a DC power flow and the mean of the voltage set points; with
`init="flat"` pandapower does not converge for RealGrid, below. More causes are in
[Power flow does not converge](/learn/guides/power-flow-does-not-converge).

## How well it does on a real size

RealGrid, from the same series, is the size of a national grid. The same comparison with its SV profile:

| Model | Buses compared | Median difference | Largest difference |
|:--|--:|--:|--:|
| SmallGrid | 118 | 0.000005 pu | 0.00014 pu |
| RealGrid | 6,051 | 0.00025 pu | 0.032 pu |

In RealGrid 160 buses are more than 0.01 pu off. pandapower and OpenFlux (the version after 0.22.0) agree with each other within 1e-9 pu there, so the difference is in the
conversion or in the model, not in the solution. We have not traced it further. The other 207 of its 6,258 buses have no supply or are out of service.

To go on with the network, see [N-1 contingency analysis in Python](/learn/guides/n-1-python), or
[Convert a pandapower net to PSS/E or MATPOWER](/learn/guides/pandapower-to-psse) for what switches, taps and iron losses become.
