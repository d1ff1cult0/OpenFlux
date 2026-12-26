"""Writes the distribution networks of the case library from those in pandapower.

    pip install pandapower==3.5.6 openflux-engine && python web/library/make.py

A line with an open switch is out of service here, so that the network has no extra buses at the open ends. The
power flow of every file is compared with that of pandapower.
"""

import warnings
from pathlib import Path

import numpy as np
import openflux
import pandapower as pp
import pandapower.networks as nw
from openflux.pandapower import from_pandapower

warnings.filterwarnings("ignore")
HERE = Path(__file__).parent
CREDIT = "From pandapower {} (BSD-3-Clause, see LICENSE.pandapower), converted by OpenFlux."
NETWORKS = {
    # The buses of the paper are 1 to 33.
    "case33bw": (nw.case33bw, lambda bus: bus + 1),
    # A bus of a MATPOWER case cannot have number 0.
    "cigre_mv": (nw.create_cigre_network_mv, lambda bus: bus or 100),
    "cigre_hv": (nw.create_cigre_network_hv, lambda bus: bus + 1),
    "mv_oberrhein": (nw.mv_oberrhein, lambda bus: bus or 1000),
}

for name, (make, number) in NETWORKS.items():
    net = make()
    opened = net.switch[~net.switch.closed]
    assert set(opened.et) <= {"l"}, "only lines have open switches"
    net.line.loc[opened.element, "in_service"] = False
    net.switch = net.switch.drop(opened.index)
    case = from_pandapower(net)
    document = case.network.to_dict()
    document["name"] = name
    for bus in document["buses"]:
        bus["id"] = number(bus["id"])
    for table in ("loads", "generators", "shunts"):
        for element in document[table]:
            element["bus"] = number(element["bus"])
    for branch in document["branches"]:
        branch["from"], branch["to"] = number(branch["from"]), number(branch["to"])
        if (branch.get("rate_a_mva") or 0) > 1e4:  # "no limit", written as a number
            branch["rate_a_mva"] = None
    ids = [bus["id"] for bus in document["buses"]]
    assert len(set(ids)) == len(ids) and min(ids) > 0
    path = HERE / f"{name}.m"
    path.write_text(openflux.Network.from_dict(document).to_matpower(CREDIT.format(pp.__version__)), encoding="utf-8")

    pp.runpp(net, numba=False, calculate_voltage_angles=True, tolerance_mva=1e-9)
    result = openflux.solve(openflux.load(path))
    at = {bus: k for k, bus in enumerate(result.buses["id"])}
    rows = [at[number(case.buses[bus])] for bus in net.bus.index]
    apart = np.nanmax(np.abs(result.buses["vm_pu"][rows] - net.res_bus.vm_pu.to_numpy()))
    turned = np.nanmax(np.abs(result.buses["va_deg"][rows] - net.res_bus.va_degree.to_numpy()))
    print(f"{name}: {len(ids)} buses, {len(document['branches'])} branches, within {apart:.1e} pu and {turned:.1e} degrees of pandapower")
    assert apart < 1e-7 and turned < 1e-5
