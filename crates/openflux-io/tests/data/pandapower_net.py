"""Writes pandapower_net.json, a made-up net with every element that the reader knows, and
pandapower_net.expected.json with the voltages that pandapower finds.

    python crates/openflux-io/tests/data/pandapower_net.py
"""

import json
import math
from pathlib import Path

import pandapower as pp

net = pp.create_empty_network(name="every element", sn_mva=10.0, add_stdtypes=False)
a, b = pp.create_bus(net, 110, name="Grid"), pp.create_bus(net, 110)
c, d = pp.create_bus(net, 20, name="Station"), pp.create_bus(net, 20)
e, f, g = (pp.create_bus(net, 20) for _ in range(3))
h, i = pp.create_bus(net, 10), pp.create_bus(net, 0.4)
off, alone = pp.create_bus(net, 20, in_service=False), pp.create_bus(net, 20)
pp.create_ext_grid(net, a, vm_pu=1.02, va_degree=10)
hv = {"r_ohm_per_km": 0.06, "x_ohm_per_km": 0.4, "c_nf_per_km": 9, "max_i_ka": 0.6}
mv = {"r_ohm_per_km": 0.16, "x_ohm_per_km": 0.12, "c_nf_per_km": 270, "max_i_ka": 0.3}
pp.create_line_from_parameters(net, a, b, 20, parallel=2, **hv)
pp.create_line_from_parameters(net, d, e, 3, g_us_per_km=2, **mv)
cut = pp.create_line_from_parameters(net, e, f, 4, **mv)
pp.create_line_from_parameters(net, c, f, 5, df=0.8, max_loading_percent=80, **mv)
pp.create_line_from_parameters(net, f, off, 2, **mv)
pp.create_line_from_parameters(net, f, g, 1, **mv)
pp.create_transformer3w_from_parameters(
    net, b, c, h, 110, 20, 10, 40, 25, 15, 10, 11, 12, 0.3, 0.31, 0.32, 30, 0.1,
    shift_mv_degree=0, shift_lv_degree=30, tap_side="hv", tap_step_percent=1.2, tap_pos=-3, tap_neutral=0,
    tap_min=-8, tap_max=8, tap_changer_type="Ratio",
)  # fmt: skip
pp.create_transformer_from_parameters(
    net, g, i, 0.63, 20, 0.4, 1.2, 6, 1.4, 0.3, shift_degree=150, tap_side="lv", tap_neutral=0, tap_min=-2,
    tap_max=2, tap_step_percent=2.5, tap_step_degree=30, tap_pos=1, tap_changer_type="Ratio", parallel=2,
)  # fmt: skip
pp.create_switch(net, c, d, "b")
pp.create_switch(net, e, cut, "l", closed=False)
pp.create_load(net, e, 2, 0.5, const_z_p_percent=30, const_i_p_percent=20, const_z_q_percent=10, const_i_q_percent=40)
pp.create_load(net, i, 0.8, 0.2, scaling=0.9)
pp.create_sgen(net, i, 0.3, 0.05)
pp.create_sgen(net, h, 1.0, 0.1)
pp.create_gen(net, h, 5, vm_pu=1.01, min_q_mvar=-9, max_q_mvar=9)
pp.create_storage(net, f, 0.4, 1, q_mvar=0.1)
pp.create_motor(net, i, 0.1, 0.85, efficiency_percent=95, loading_percent=70)
pp.create_ward(net, f, 0.3, 0.1, 0.2, 0.05)
pp.create_xward(net, g, 0.1, 0.05, 0.1, 0.02, 0.5, 4, 1.0)
pp.create_shunt(net, c, q_mvar=-1.2, p_mw=0.01, vn_kv=21, step=2, max_step=3)
pp.create_impedance(net, e, g, 0.02, 0.06, 5, gf_pu=0.001, bf_pu=0.01, gt_pu=0.002, bt_pu=0.02)
pp.create_dcline(net, b, h, 2, loss_percent=1, loss_mw=0.05, vm_from_pu=1.02, vm_to_pu=1.01)
pp.create_asymmetric_load(net, i, p_a_mw=0.01, p_b_mw=0.02, q_c_mvar=0.01)

here = Path(__file__).parent
pp.to_json(net, str(here / "pandapower_net.json"))
pp.runpp(net, tolerance_mva=1e-10, numba=False)
rows = {str(k): [r.vm_pu, r.va_degree] for k, r in net.res_bus.iterrows() if not math.isnan(r.vm_pu)}
expected = {"pandapower": pp.__version__, "vm_pu_va_degree": rows}
(here / "pandapower_net.expected.json").write_text(json.dumps(expected, indent=1) + "\n")
