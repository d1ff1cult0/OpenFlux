"""Draws the map of the guide on connection capacity and checks its numbers with pandapower.

    python crates/openflux-python/benchmarks/connection_capacity_map.py           # the map
    python crates/openflux-python/benchmarks/connection_capacity_map.py --check   # about five minutes

Needs simbench, matplotlib, networkx and numba next to openflux and pandapower.
"""

import copy
import json
import logging
import sys
import warnings
from pathlib import Path

import numpy as np
import pandapower as pp
import pandas as pd
import simbench
from openflux.pandapower import from_pandapower

FIGURE = Path(__file__).parents[3] / "content/learn/guides/figures/connection-capacity-simbench.svg"
CASES = ["hL", "hW", "hPV", "lW", "lPV"]
BOUNDS = [25, 50, 75, 100]
RAMP = ["#dcefed", "#a5d3cf", "#66afa9", "#2b8680", "#08524e"]

warnings.filterwarnings("ignore")
logging.disable(logging.CRITICAL)


def planning_case(net, name):
    f = net.loadcases.loc[name]
    n = copy.deepcopy(net)
    n.load.p_mw *= f.pload
    n.load.q_mvar *= f.qload
    n.sgen.p_mw *= n.sgen.type.map({"Wind": f.Wind_p, "PV": f.PV_p})
    n.ext_grid.vm_pu = f.Slack_vm
    return n


def capacity(net):
    return from_pandapower(net).capacity(max_mw=500, outages="branches")


def draw(net):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fonts = ["Archivo", "Arial", "Liberation Sans", "DejaVu Sans"]
    plt.rcParams.update({"font.family": "sans-serif", "font.sans-serif": fonts, "font.size": 11})
    plt.rcParams.update({"svg.fonttype": "none", "svg.hashsalt": "openflux"})
    room = pd.DataFrame({c: capacity(planning_case(net, c)).max_mw for c in CASES}).min(axis=1)
    xy = np.array([json.loads(g)["coordinates"] for g in net.bus.geo.loc[room.index]])
    at = dict(zip(room.index, xy, strict=True))
    fig, ax = plt.subplots(figsize=(7.2, 5.6), layout="constrained")
    for line in net.line.itertuples():
        ax.plot(*zip(at[line.from_bus], at[line.to_bus], strict=True), color="#9aa5b0", lw=1.2, zorder=1)
    ax.set_aspect(1 / np.cos(np.radians(xy[:, 1].mean())))
    group = np.digitize(room, BOUNDS)
    names = [f"below {BOUNDS[0]} MW", *(f"{a} to {b} MW" for a, b in zip(BOUNDS, BOUNDS[1:]))]  # noqa: B905
    for k, name in enumerate([*names, f"{BOUNDS[-1]} MW or more"]):
        here = group == k
        ax.scatter(*xy[here].T, s=70, color=RAMP[k], edgecolor="#44505c", lw=0.8, zorder=2, label=name)
    ax.legend(frameon=False, loc="upper center", bbox_to_anchor=(0.5, 0), ncols=5, columnspacing=1, handletextpad=0.2)
    ax.axis("off")
    fig.savefig(FIGURE, metadata={"Date": None})
    if len(sys.argv) > 1:
        fig.savefig(sys.argv[1], dpi=110)


def check(net):
    """Every plant at its capacity, after every outage, in pandapower: which limits are violated?"""
    import networkx as nx
    from pandapower import topology

    table = capacity(net)
    plant = pp.create_sgen(net, table.index[0], p_mw=0.0)

    def solve(bus, mw):
        net.sgen.loc[plant, ["bus", "p_mw"]] = bus, mw
        pp.runpp(net, tolerance_mva=1e-7)
        loading = pd.concat([net.res_line.loading_percent, net.res_trafo.loading_percent]).fillna(0).to_numpy()
        return loading, net.res_bus.vm_pu.to_numpy()

    def violated(now, was):
        loading = (now[0] > 100) & ((was[0] <= 100) | (now[0] > was[0] + 5))
        sides = [(0.9 - now[1], 0.9 - was[1]), (now[1] - 1.1, was[1] - 1.1)]
        voltage = [(beyond > np.where(before > 1e-9, before + 0.005, 1e-9)).any() for beyond, before in sides]
        return loading.any() or any(voltage)

    flows, wrong, above = 0, [], {}
    elements = [None, *(("line", i) for i in net.line.index), *(("trafo", i) for i in net.trafo.index)]
    for element in elements:
        if element:
            net[element[0]].loc[element[1], "in_service"] = False
        supplied = nx.node_connected_component(topology.create_nxgraph(net), net.ext_grid.bus.iloc[0])
        before = solve(table.index[0], 0.0)
        name = f"{element[0]} {element[1]} ({net[element[0]].name[element[1]]})" if element else ""
        for bus, row in table.iterrows():
            if bus in supplied:
                flows += 1
                if violated(solve(bus, row.max_mw), before):
                    wrong.append((bus, name, round(net.res_trafo.loading_percent.max(), 4)))
                if row.limit and row.outage == name:
                    above[bus] = violated(solve(bus, 1.0012 * row.max_mw + 0.005), before)
        if element:
            net[element[0]].loc[element[1], "in_service"] = True
    print(f"{flows} power flows at the capacities, with a violation: {wrong}")
    print(f"a little above, the limit is violated at {sum(above.values())} of {len(above)} buses")


if __name__ == "__main__":
    network = simbench.get_simbench_net("1-HV-urban--0-no_sw")
    if "--check" in sys.argv:
        check(planning_case(network, "lW"))
    else:
        draw(network)
