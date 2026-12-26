# Draw a power network in Python, with or without coordinates

Most test cases have no coordinates, and most plotting functions need them. This guide draws a
network from its lines alone, with the loading of every line and the voltage of every bus, for
MATPOWER and PSS/E files, pandapower nets and PyPSA networks. The picture is an SVG: sharp
in a report or thesis at any size. For a PSS/E file, go to
[a single-line diagram from a RAW file](#a-single-line-diagram-from-a-psse-raw-file).

```sh
pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.21.0
pip install matplotlib "pandapower==3.5.6" "pypsa==1.2.0"
```

The newest PyPSA, 1.4.0, needs pandas 3, and pandapower 3.5.6 needs pandas 2, so pip refuses the two together. You need only the one you use.

## A MATPOWER or PSS/E case

```python
import openflux

net = openflux.load("example:ieee118")     # or "case.m", "case.raw"
result = openflux.solve(net)
drawing = net.draw(result)
drawing.save("ieee118.svg")
print(drawing)
```

```text
<openflux.Drawing of 118 buses; save('name.svg') writes it>
```

![Diagram of the IEEE 118-bus network. Ten lines around buses 38, 49, 69 and 70 are red, which means loaded over 100 %. Bus 38 has the lowest voltage.](draw-ieee118.svg "IEEE 118-bus network with the operating point of the file. Squares are buses with a generator, double circles are transformers. Computed with OpenFlux.")

In a notebook, end a cell with `net.draw(result)` and the picture appears below it. Point at a line or
bus to read its loading or voltage. Without a result, `net.draw()` shows only the network. Up to 30 buses
the values are written next to the buses and lines too.

The picture answers a question that a table of loadings does not: why these ten? They surround bus 69, the
slack bus. The file fixes the output of all other generators, so bus 69 has to supply the rest: 1,820 of 4,486 MW,
which leaves through the few lines around it.

## A single-line diagram from a PSS/E RAW file

A `.raw` file has buses, lines and transformers, but no drawing: PSS/E keeps one-line diagrams in a separate `.sld` file. If you have
only the `.raw`, the diagram can be made from the connections:

```sh
curl -O https://raw.githubusercontent.com/lanl-ansi/PowerModels.jl/a4dc996/test/data/pti/case24.raw
```

```python
case = openflux.load("case24.raw")          # PSS/E versions 29 to 35, without PSS/E
solved = openflux.solve(case)
places = dict(case.draw().positions)
x, y = places[10]
places[10] = (x, y - 0.6)                   # optional: bus 10 was under the line from 8 to 9
case.draw(solved, positions=places).save("case24.svg")
```

![Diagram of 24 numbered buses. Five transformers join the buses 1 to 10 at the left with the others. Next to buses and lines stand the voltages and the loadings.](draw-raw-case24.svg "One-line diagram of case24.raw, the 24-bus IEEE reliability test system, with its power flow. Computed with OpenFlux.")

One line stands for the three phases, a double circle is a transformer and a square a bus with a generator. Parallel circuits lie on top of each other.
`case.draw(solved)` alone gives the calculated layout, and `positions` is there to improve it.

What it is not: OpenFlux does not read or write `.sld` files, so the picture does not open as a diagram in PSS/E. And it shows buses and
branches, not the busbars and breakers of a substation. Files of version 34 and 35 can describe those, but OpenFlux does not use that part. To see the diagram without Python, open the `.raw` file in the
[Grid workbench](/engineer/grid): it stays in your browser.

## A pandapower net

`from_pandapower` reads the net. If it has coordinates, `draw` uses them:

```python
import pandapower.networks as nw
from openflux.pandapower import from_pandapower

case = from_pandapower(nw.mv_oberrhein())
result = openflux.solve(case.network)
case.draw(result).save("oberrhein-map.svg")
```

![The 20 kV network on a map: lines run between clusters of substations and cross in some places.](draw-oberrhein-map.svg "The Oberrhein network of pandapower at its coordinates. Computed with OpenFlux.")

A map shows where things are. It does not show well how they are connected. For that, leave the
coordinates out:

```python
case.draw(result, coordinates=False).save("oberrhein-lines.svg")
```

![The same network without the map: two separate trees, each with one transformer from which long feeders go out. Buses become redder towards the ends of the feeders.](draw-oberrhein-lines.svg "The same network and the same power flow, drawn from its lines alone.")

Now you can see that these are two separate networks, each with its own 110 kV connection, and that the voltage falls
towards the end of the feeders. A line with an open switch ends just before the bus, because that is what the
power flow calculates.

pandapower has a plotting function of its own, `pandapower.plotting.simple_plot(net)`, which can draw
switches and loads as symbols. For a net without coordinates it calculates some with the `igraph` package,
which you install separately. It does not colour lines by their loading unless you add collections yourself.

## A PyPSA network

The example is PyPSA's model of the German transmission grid at noon, after an optimised dispatch:

```python
import pypsa
from openflux.pypsa import from_pypsa

n = pypsa.examples.scigrid_de()              # PyPSA downloads it
n.optimize(solver_name="highs")
n.optimize.fix_optimal_dispatch()            # optimal dispatch becomes the set points
n.generators["control"] = "PV"               # generators hold the voltage

case = from_pypsa(n, n.snapshots[12])
case.draw(openflux.solve(case.network)).save("germany.svg")
```

![The German transmission grid on a map, 585 buses. Most lines are grey, some are yellow or orange, and about ten are red.](draw-scigrid-map.svg "SciGRID network of Germany at 12 h of the example day, AC power flow. Data: SciGRID, via the examples of PyPSA. Computed with OpenFlux.")

This uses `n.buses.x` and `n.buses.y`. If those are empty the places are calculated.
`n.plot()` does need them: without coordinates it draws all buses at one point. For a map with coastlines and
borders, `n.plot()` with `cartopy` is the better tool.

## Your own colours, with Matplotlib

`drawing.positions` has the place of every bus, so any other plot can use it. Here with the voltage angles:

```python
import matplotlib.pyplot as plt

result = openflux.solve(net)
at = net.draw().positions
fig, ax = plt.subplots(figsize=(8, 4))
for a, b in zip(result.branches["from"], result.branches["to"]):
    ax.plot(*zip(at[a], at[b]), color="0.8", lw=1, zorder=1)
x, y = zip(*(at[bus] for bus in result.buses["id"]))
dots = ax.scatter(x, y, c=result.buses["va_deg"], s=25, zorder=2)
fig.colorbar(dots, label="voltage angle (degrees)")
ax.set_aspect("equal")
ax.axis("off")
fig.savefig("angles.pdf")
```

The other way round works as well: `net.draw(result, positions={1: (x, y), ...})` takes places that you choose, with y
upwards. Pass the positions of one drawing to the next to compare two situations of the same network.

## How the places are calculated

The distance between two buses in the picture should follow the number of lines between them in the network. The
code starts from classical multidimensional scaling and then reduces the weighted error of all distances step by step,
a method called stress majorization (Gansner, Koren and North, *Graph Drawing by Stress Majorization*, 2004). It
gives the same picture every time.

The time grows quickly with the size of the network: 0.02 s for 118 buses, 1.4 s for 1,354 and 21 s for 2,853. Above 3,000 buses
you have to give positions. The IEEE 14-bus network is an exception: it gets the drawing that textbooks use.

Length in the picture says nothing about kilometres or impedance. For a single-line diagram with busbars, breakers and bays you need a
drawing program.

To look at a network without writing code, open the file in the [grid workbench](/engineer/grid).
