"""Writes the standard lines, cables and transformers of the Grid workbench, and power flows to test them with.

    pip install pandapower==3.5.6 && python web/library/standard_types.py

The values are those of pandapower's standard types (BSD-3-Clause, see LICENSE.pandapower). The networks of
standardTypes.reference.json have the same types, made and solved by pandapower itself. The no-load losses and
currents of the transformers are 0 there, because the workbench leaves them out, and so is the phase shift;
`with_core` has the voltages with the no-load values, to see what that changes.
"""

import json
from pathlib import Path

import pandapower as pp

ENGINE = Path(__file__).parents[1] / "src" / "engine"

LINES = [
    ("cable", 0.4, "NAYY 4x50 SE"),
    ("cable", 0.4, "NAYY 4x150 SE"),
    ("overhead", 0.4, "94-AL1/15-ST1A 0.4"),
    ("cable", 10, "NA2XS2Y 1x150 RM/25 6/10 kV"),
    ("cable", 10, "NA2XS2Y 1x240 RM/25 6/10 kV"),
    ("overhead", 10, "94-AL1/15-ST1A 10.0"),
    ("cable", 20, "NA2XS2Y 1x150 RM/25 12/20 kV"),
    ("cable", 20, "NA2XS2Y 1x240 RM/25 12/20 kV"),
    ("overhead", 20, "94-AL1/15-ST1A 20.0"),
    ("overhead", 20, "243-AL1/39-ST1A 20.0"),
    ("cable", 110, "N2XS(FL)2Y 1x240 RM/35 64/110 kV"),
    ("overhead", 110, "243-AL1/39-ST1A 110.0"),
    ("overhead", 110, "490-AL1/64-ST1A 110.0"),
    ("overhead", 220, "490-AL1/64-ST1A 220.0"),
    ("overhead", 220, "679-AL1/86-ST1A 220.0"),
    ("overhead", 380, "490-AL1/64-ST1A 380.0"),
    ("overhead", 380, "679-AL1/86-ST1A 380.0"),
]
TRANSFORMERS = [
    "160 MVA 380/110 kV",
    "100 MVA 220/110 kV",
    "40 MVA 110/20 kV",
    "25 MVA 110/20 kV",
    "40 MVA 110/10 kV",
    "0.63 MVA 20/0.4 kV",
    "0.4 MVA 20/0.4 kV",
    "0.4 MVA 10/0.4 kV",
]

# Buses: base voltage and load. Branches: from, to, type and, for a line, length and circuits.
NETWORKS = {
    "from 110 kV to 0.4 kV": {
        "base_mva": 100,
        "buses": [(110, 0, 0), (110, 12, 3), (20, 8, 2), (20, 3, 1), (0.4, 0.3, 0.1), (0.4, 0.04, 0.01)],
        "branches": [
            (1, 2, "243-AL1/39-ST1A 110.0", 60, 2),
            (2, 3, "40 MVA 110/20 kV", None, 1),
            (3, 4, "NA2XS2Y 1x240 RM/25 12/20 kV", 5, 1),
            (4, 5, "0.63 MVA 20/0.4 kV", None, 1),
            (5, 6, "NAYY 4x150 SE", 0.2, 1),
        ],
    },
    # The bases are not the rated voltages, and the transformers go from the low to the high side.
    "at 400 kV, transformers from the low side": {
        "base_mva": 1000,
        "buses": [(115, 0, 0), (400, 0, 0), (400, 150, 40)],
        "branches": [(1, 2, "160 MVA 380/110 kV", None, 2), (2, 3, "679-AL1/86-ST1A 380.0", 100, 1)],
    },
}


def solve(network, core):
    net = pp.create_empty_network(sn_mva=network["base_mva"], f_hz=50)
    for kv, p, q in network["buses"]:
        bus = pp.create_bus(net, kv)
        if p or q:
            pp.create_load(net, bus, p, q)
    pp.create_ext_grid(net, 0, vm_pu=1.02)
    kv = [bus[0] for bus in network["buses"]]
    for start, end, name, km, count in network["branches"]:
        if km:
            pp.create_line(net, start - 1, end - 1, km, name, parallel=count)
        else:
            hv, lv = (start, end) if kv[start - 1] > kv[end - 1] else (end, start)
            pp.create_transformer(net, hv - 1, lv - 1, name, parallel=count)
    if not core:
        net.trafo[["pfe_kw", "i0_percent"]] = 0.0
    net.trafo["shift_degree"] = 0.0
    pp.runpp(net, tolerance_mva=1e-9, calculate_voltage_angles=True, max_iteration=30)
    return net


def record(network):
    net = solve(network, core=False)
    return {
        **network,
        "vm_pu": net.res_bus.vm_pu.tolist(),
        "va_degree": net.res_bus.va_degree.tolist(),
        "slack_mva": [net.res_ext_grid.p_mw[0], net.res_ext_grid.q_mvar[0]],
        "with_core": {"vm_pu": solve(network, core=True).res_bus.vm_pu.tolist()},
    }


types = pp.create_empty_network().std_types
note = f"Standard types of pandapower {pp.__version__} (BSD-3-Clause, web/library/LICENSE.pandapower), by web/library/standard_types.py"
table = {
    "source": note,
    "lines": [
        {"name": name, "kind": kind, "kv": kv}
        | {short: types["line"][name][long] for short, long in {"r": "r_ohm_per_km", "x": "x_ohm_per_km", "c": "c_nf_per_km"}.items()}
        | {"amps": round(types["line"][name]["max_i_ka"] * 1000)}
        for kind, kv, name in LINES
    ],
    "transformers": [
        {"name": name}
        | {
            short: types["trafo"][name][long]
            for short, long in {"sn": "sn_mva", "hv": "vn_hv_kv", "lv": "vn_lv_kv", "uk": "vk_percent", "ukr": "vkr_percent", "p0": "pfe_kw", "i0": "i0_percent", "step": "tap_step_percent", "group": "vector_group"}.items()
        }
        for name in TRANSFORMERS
    ],
}
reference = {"source": f"pandapower {pp.__version__} runpp, by web/library/standard_types.py", "networks": {name: record(n) for name, n in NETWORKS.items()}}
for file, content in {"standardTypes.json": table, "standardTypes.reference.json": reference}.items():
    (ENGINE / file).write_text(json.dumps(content, indent=1) + "\n", encoding="utf-8")
