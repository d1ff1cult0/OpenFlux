"""Nets with tap tables and step tables, opened from the JSON file of pandapower."""

import numpy as np
import pytest

pp = pytest.importorskip("pandapower")
import pandapower.networks as nw  # noqa: E402
import pandas as pd  # noqa: E402

import openflux  # noqa: E402

THREE = [f"{v}_{side}_percent" for v in ("vk", "vkr") for side in ("hv", "mv", "lv")]


def check(net, tmp_path):
    """Opens the net as a file, and compares all voltages with those of pandapower."""
    pp.runpp(net, tolerance_mva=1e-9)
    path = tmp_path / "net.json"
    pp.to_json(net, str(path))
    result = openflux.solve(openflux.load(path), tolerance_pu=1e-11)
    assert result.converged
    found = {int(i): (v, a) for i, v, a in zip(*(result.buses[c] for c in ("id", "vm_pu", "va_deg")), strict=True)}
    shared = [i for i in net.res_bus.index if i in found and net.bus.in_service[i]]
    assert len(shared) > 5
    ours = np.array([found[i] for i in shared])
    np.testing.assert_allclose(ours[:, 0], net.res_bus.vm_pu[shared], atol=1e-8)
    turned = (ours[:, 1] - net.res_bus.va_degree[shared] + 180) % 360 - 180
    np.testing.assert_allclose(turned, 0, atol=1e-6)
    return net.res_bus.vm_pu.copy()


def with_table(net, element, rows):
    net["trafo_characteristic_table"] = pd.DataFrame(rows)
    net[element]["id_characteristic_table"] = pd.array([rows[0]["id_characteristic"]] * len(net[element]), dtype="Int64")
    net[element]["tap_dependency_table"] = True
    net[element]["tap_pos"] = 2


@pytest.mark.parametrize("side", ["hv", "lv"])
def test_transformers_with_a_tap_table(side, tmp_path):
    net = nw.example_multivoltage()
    plain = check(net, tmp_path)
    row = {"id_characteristic": 4, "voltage_ratio": 1.03, "angle_deg": 5.0, "vk_percent": 14.0, "vkr_percent": 0.6}
    with_table(net, "trafo", [row | {"step": 1, "voltage_ratio": 1.4}, row | {"step": 2}])
    net.trafo["tap_side"] = side
    assert (check(net, tmp_path) - plain).abs().max() > 1e-3


@pytest.mark.parametrize("side", ["hv", "mv", "lv"])
@pytest.mark.parametrize("star", [False, True])
def test_three_windings_with_a_tap_table(side, star, tmp_path):
    net = nw.example_multivoltage()
    plain = check(net, tmp_path)
    row = {"id_characteristic": 0, "step": 2, "voltage_ratio": 0.96, "angle_deg": -3.0}
    with_table(net, "trafo3w", [row | dict(zip(THREE, (11.0, 12.0, 13.0, 0.4, 0.5, 0.6), strict=True))])
    net.trafo3w["tap_side"] = side
    net.trafo3w["tap_at_star_point"] = star
    assert (check(net, tmp_path) - plain).abs().max() > 1e-3


def test_a_shunt_with_a_table_of_steps(tmp_path):
    net = nw.example_multivoltage()
    net.shunt["step"] = 2
    net.shunt["max_step"] = 3
    plain = check(net, tmp_path)
    net["shunt_characteristic_table"] = pd.DataFrame(
        {"id_characteristic": [0, 0], "step": [1, 2], "q_mvar": [-1.0, -7.0], "p_mw": [0.0, 0.3]}
    )
    net.shunt["id_characteristic_table"] = pd.array([0] * len(net.shunt), dtype="Int64")
    net.shunt["step_dependency_table"] = True
    assert (check(net, tmp_path) - plain).abs().max() > 1e-4


def test_a_position_that_is_not_in_the_table(tmp_path):
    net = nw.example_multivoltage()
    row = {"id_characteristic": 0, "step": 1, "voltage_ratio": 1.0, "angle_deg": 0.0, "vk_percent": 10.0, "vkr_percent": 0.3}
    with_table(net, "trafo", [row])
    path = tmp_path / "net.json"
    pp.to_json(net, str(path))
    with pytest.raises(ValueError, match="trafo 0 has tap_pos 2, and number 0 of trafo_characteristic_table has no row for it"):
        openflux.load(path)
