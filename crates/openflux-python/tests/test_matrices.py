"""Matrices and distribution factors, against the power flows they describe."""

from pathlib import Path

import numpy as np
import openflux
import pytest
from openflux.matrices import admittance, flow_sensitivities, jacobian, lodf, ptdf, voltage_sensitivities

CASES = Path(__file__).resolve().parents[3] / "validation" / "cases"
# Phase shifters, parallel lines, radial branches, taps and shunts.
FILES = [
    "openflux/of_5bus_edge.m",
    "pglib/pglib_opf_case14_ieee.m",
    "pglib/pglib_opf_case118_ieee.m",
    "pglib/pglib_opf_case300_ieee.m",
]


@pytest.fixture(params=FILES, ids=lambda f: Path(f).stem)
def net(request):
    return openflux.load(CASES / request.param)


def islands(buses, branches):
    label = {bus["id"]: bus["id"] for bus in buses}

    def root(i):
        while label[i] != i:
            i = label[i]
        return i

    for branch in branches:
        if branch["in_service"]:
            label[root(branch["from"])] = root(branch["to"])
    return len({root(i) for i in label})


def dc_flow(document):
    result = openflux.solve(openflux.Network.from_dict(document), "dc")
    return result.branches["p_from_mw"]


def test_ptdf_is_the_change_of_the_dc_flow(net):
    table = ptdf(net)
    document = net.to_dict()
    before = dc_flow(document)
    assert table.shape == (len(document["branches"]), len(document["buses"]))
    for i in range(0, len(document["buses"]), 1 + len(document["buses"]) // 10):
        bus = document["buses"][i]
        if bus["kind"] == "isolated":
            continue
        extra = {"bus": bus["id"], "p_mw": -50.0, "q_mvar": 0.0, "in_service": True}
        after = dc_flow(document | {"loads": [*document["loads"], extra]})
        np.testing.assert_allclose(table[:, i], (after - before) / 50, atol=1e-10)


def test_lodf_is_the_dc_flow_after_the_outage(net):
    document = net.to_dict()
    before = dc_flow(document)
    table = lodf(net)
    for o in range(0, len(before), 1 + len(before) // 15):
        branches = [dict(b) for b in document["branches"]]
        whole = islands(document["buses"], branches)
        branches[o]["in_service"] = False
        # Also if the part cut off has a generator and could run on its own.
        if islands(document["buses"], branches) > whole:
            assert np.isnan(table[:, o]).all()
            continue
        after = dc_flow(document | {"branches": branches})
        np.testing.assert_allclose(before + table[:, o] * before[o], after, atol=1e-7)


def test_selections_are_rows_and_columns_of_the_whole():
    net = openflux.load(CASES / FILES[2])
    np.testing.assert_array_equal(ptdf(net, [7, 3]), ptdf(net, threads=1)[[7, 3]])
    np.testing.assert_array_equal(lodf(net, [7, 3]), lodf(net, threads=1)[:, [7, 3]])
    with pytest.raises(ValueError, match="no branch 186"):
        ptdf(net, [186])
    with pytest.raises(ValueError, match="counted from 0"):
        lodf(net, [-1])


def test_distributed_slack_does_not_change_transfers():
    net = openflux.load(CASES / FILES[1])
    single, weights = ptdf(net), np.arange(14.0)
    shared = ptdf(net, slack=weights)
    np.testing.assert_allclose(shared @ weights, 0, atol=1e-10)
    np.testing.assert_allclose(
        shared[:, 3] - shared[:, 9], single[:, 3] - single[:, 9], atol=1e-12
    )
    with pytest.raises(ValueError, match="shape"):
        ptdf(net, slack=[1, 2])
    with pytest.raises(ValueError, match="sum"):
        ptdf(net, slack=np.zeros(14))


def test_admittance_gives_the_solved_flows(net):
    pytest.importorskip("scipy")
    y = admittance(net)
    result = openflux.solve(openflux.balance(net), tolerance_pu=1e-10)
    v = result.buses["vm_pu"] * np.exp(1j * np.radians(result.buses["va_deg"]))
    ends = net.to_dict()["branches"]
    position = {b["id"]: i for i, b in enumerate(net.to_dict()["buses"])}
    for matrix, end in ((y.from_end, "from"), (y.to_end, "to")):
        at = np.array([position[b[end]] for b in ends])
        power = v[at] * np.conj(matrix @ v) * net.base_mva
        np.testing.assert_allclose(power.real, result.branches[f"p_{end}_mw"], atol=1e-6)
        np.testing.assert_allclose(power.imag, result.branches[f"q_{end}_mvar"], atol=1e-6)
    injected = v * np.conj(y.bus @ v) * net.base_mva
    np.testing.assert_allclose(injected.real, result.buses["p_injection_mw"], atol=1e-6)


def test_jacobian_is_the_derivative_of_the_injections(net):
    pytest.importorskip("scipy")
    net = openflux.balance(net)
    result = openflux.solve(net)
    matrix, angle, magnitude = jacobian(net, result)
    assert matrix.shape == (len(angle) + len(magnitude),) * 2
    ybus = admittance(net).bus
    vm, va = result.buses["vm_pu"], np.radians(result.buses["va_deg"])

    def injections(vm, va):
        v = vm * np.exp(1j * va)
        s = v * np.conj(ybus @ v)
        return np.concatenate([s.real[angle], s.imag[magnitude]])

    direction = np.random.default_rng(1).normal(size=matrix.shape[0])
    dva, dvm = np.zeros_like(va), np.zeros_like(vm)
    dva[angle], dvm[magnitude] = direction[: len(angle)], direction[len(angle) :]
    h = 1e-6
    difference = injections(vm + h * dvm, va + h * dva) - injections(vm - h * dvm, va - h * dva)
    expected = difference / (2 * h)
    np.testing.assert_allclose(matrix @ direction, expected, atol=1e-6 * abs(expected).max())


@pytest.mark.parametrize(
    "model",
    [{}, {"const_z_p_percent": 60, "const_z_q_percent": 30, "const_i_p_percent": 20, "const_i_q_percent": 70}],
)
def test_voltage_sensitivities_are_the_change_of_the_solution(model):
    """Against the power flow itself, also where the loads depend on the voltage."""
    pytest.importorskip("scipy")
    document = openflux.load("example:ieee14").to_dict()
    document["loads"] = [load | model for load in document["loads"]]

    def solved(k=None, **extra):
        loads = document["loads"]
        if k is not None:
            loads = [*loads, {"bus": document["buses"][k]["id"], "p_mw": 0.0, "q_mvar": 0.0, "in_service": True} | extra]
        r = openflux.solve(openflux.Network.from_dict(document | {"loads": loads}), tolerance_pu=1e-12)
        return r.buses["vm_pu"], r.buses["va_deg"]

    tables = voltage_sensitivities(openflux.Network.from_dict(document))
    h = 0.01
    for k in range(len(document["buses"])):
        for name, vm, va in (("p_mw", tables.vm_p, tables.va_p), ("q_mvar", tables.vm_q, tables.va_q)):
            # More load is less power that enters.
            less, more = solved(k, **{name: h}), solved(k, **{name: -h})
            np.testing.assert_allclose(vm[:, k], (more[0] - less[0]) / (2 * h), atol=2e-8)
            np.testing.assert_allclose(va[:, k], (more[1] - less[1]) / (2 * h), atol=2e-6)


def test_voltage_sensitivities_of_some_buses_and_without_supply():
    pytest.importorskip("scipy")
    document = openflux.load("example:ieee14").to_dict()
    whole = voltage_sensitivities(openflux.Network.from_dict(document))
    some = voltage_sensitivities(openflux.Network.from_dict(document), buses=[13, 0, 4])
    for all_of_them, chosen in zip(whole, some, strict=True):
        np.testing.assert_allclose(chosen, all_of_them[:, [13, 0, 4]], atol=1e-12)
    # The slack bus takes everything, and bus 2 holds its voltage.
    assert not whole.vm_q[:, 0].any() and not whole.vm_q[1].any() and not whole.vm_q[:, 1].any()
    with pytest.raises(ValueError, match="no bus 14: the network has 14"):
        voltage_sensitivities(openflux.Network.from_dict(document), buses=[14])
    document["buses"][13]["kind"] = "isolated"
    document["loads"] = [load for load in document["loads"] if load["bus"] != 14]
    document["branches"] = [b for b in document["branches"] if 14 not in (b["from"], b["to"])]
    dead = voltage_sensitivities(openflux.Network.from_dict(document))
    assert np.isnan(dead.vm_q[13]).all() and np.isnan(dead.vm_q[:, 13]).all()
    assert np.isfinite(dead.vm_q[:13, :13]).all()


@pytest.mark.parametrize("loading", ["power", "current"])
def test_flow_sensitivities_are_the_change_of_the_solution(loading):
    pytest.importorskip("scipy")
    document = openflux.load("example:ieee14").to_dict()
    model = {"const_z_p_percent": 40, "const_i_q_percent": 50}
    document["loads"] = [load | model for load in document["loads"]]
    document["branches"][6]["in_service"] = False
    del document["branches"][9]["rate_a_mva"]
    position = {bus["id"]: i for i, bus in enumerate(document["buses"])}

    def solved(k, **extra):
        load = {"bus": document["buses"][k]["id"], "p_mw": 0.0, "q_mvar": 0.0, "in_service": True} | extra
        r = openflux.solve(openflux.Network.from_dict(document | {"loads": [*document["loads"], load]}), tolerance_pu=1e-12)
        table = r.branches
        sizes = []
        for end in ("from", "to"):
            vm = r.buses["vm_pu"][[position[i] for i in table[end]]]
            sizes.append(np.hypot(table[f"p_{end}_mw"], table[f"q_{end}_mvar"]) / (vm if loading == "current" else 1.0))
        rate = np.array([b.get("rate_a_mva", np.nan) if b["in_service"] else np.nan for b in document["branches"]])
        percent = 100 * np.maximum(*sizes) / rate
        if loading == "power":
            np.testing.assert_allclose(percent, table["loading_percent"])
        return table["p_from_mw"], table["q_from_mvar"], percent, r.summary["branch_losses_mw"]

    net = openflux.Network.from_dict(document)
    s = flow_sensitivities(net, loading=loading)
    assert np.isnan(s.loading_p[[6, 9]]).all() and np.isfinite(np.delete(s.loading_p, [6, 9], axis=0)).all()
    assert not s.p_p[6].any()
    h = 0.01
    for k in range(len(document["buses"])):
        for name, tables in (
            ("p_mw", (s.p_p, s.q_p, s.loading_p, s.loss_p)),
            ("q_mvar", (s.p_q, s.q_q, s.loading_q, s.loss_q)),
        ):
            less, more = solved(k, **{name: h}), solved(k, **{name: -h})
            for table, low, high in zip(tables, less, more, strict=True):
                np.testing.assert_allclose(table[..., k], (high - low) / (2 * h), atol=2e-6)
    # A few rows, or a few columns, take another way to the same numbers.
    for a, b in zip(flow_sensitivities(net, branches=[12, 3], loading=loading), s, strict=True):
        np.testing.assert_allclose(a, b[[12, 3]] if b.ndim == 2 else b, atol=1e-12)
    for a, b in zip(flow_sensitivities(net, buses=[13, 0, 4], loading=loading), s, strict=True):
        np.testing.assert_allclose(a, b[..., [13, 0, 4]], atol=1e-12)
    for wrong, message in (({"branches": [20]}, "no branch 20"), ({"buses": [14]}, "no bus 14"), ({"loading": "x"}, "loading must")):
        with pytest.raises(ValueError, match=message):
            flow_sensitivities(net, **wrong)


def test_flow_sensitivities_without_losses_are_the_ptdf():
    """With little load, no resistance, taps or charging, the AC factors become those of the DC power flow."""
    pytest.importorskip("scipy")
    document = openflux.load("example:ieee14").to_dict()
    for branch in document["branches"]:
        branch |= {"r_pu": 0.0, "b_pu": 0.0, "tap_ratio": 1.0}
    document["shunts"] = []
    document["buses"] = [bus | {"kind": "pq" if bus["kind"] == "pv" else bus["kind"]} for bus in document["buses"]]
    document["loads"] = [load | {"p_mw": 1e-3, "q_mvar": 0.0} for load in document["loads"]]
    document["generators"] = [
        g | {"p_mw": 0.0, "q_mvar": 0.0, "vm_setpoint_pu": 1.0} for g in document["generators"] if g["bus"] == 1
    ]
    net = openflux.Network.from_dict(document)
    np.testing.assert_allclose(flow_sensitivities(net).p_p, ptdf(net), atol=1e-6)


def test_an_invalid_network_is_an_error():
    document = openflux.load(CASES / FILES[1]).to_dict()
    document["buses"][0]["kind"] = "pq"
    for generator in document["generators"]:
        generator["in_service"] = False
    broken = openflux.Network.from_dict(document)
    for function in (ptdf, lodf):
        with pytest.raises(ValueError):
            function(broken)
