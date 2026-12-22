"""Exchange with pandapower, checked against pandapower's own power flow."""

import json
import warnings
from pathlib import Path

import numpy as np
import openflux
import pytest

pp = pytest.importorskip("pandapower")
import pandapower.networks as nw  # noqa: E402
import pandas as pd  # noqa: E402
from openflux.pandapower import (  # noqa: E402
    UnsupportedElementsError,
    from_pandapower,
    run_timeseries,
    runpp,
    to_pandapower,
)

warnings.filterwarnings("ignore", module="pandapower")

VALIDATION = Path(__file__).resolve().parents[3] / "validation"

NETS = {
    "example_simple": nw.example_simple,
    "example_multivoltage": nw.example_multivoltage,  # 3-winding, xward, impedance, switches
    "mv_oberrhein": nw.mv_oberrhein,
    "cigre_hv": nw.create_cigre_network_hv,
    "cigre_mv_der": lambda: nw.create_cigre_network_mv(with_der="pv_wind"),
    "cigre_lv": nw.create_cigre_network_lv,
    "kerber_landnetz": nw.create_kerber_landnetz_freileitung_1,
    "panda_four_load_branch": nw.panda_four_load_branch,
    "case9": nw.case9,
    "case118": nw.case118,
    "case_illinois200": nw.case_illinois200,
    "GBnetwork": nw.GBnetwork,
}


def solve_pandapower(net, **options):
    pp.runpp(net, tolerance_mva=1e-9, numba=False, max_iteration=30, **options)
    return net


@pytest.mark.parametrize("trafo_model", ["t", "pi"])
@pytest.mark.parametrize("name", NETS)
def test_import_has_the_power_flow_of_pandapower(name, trafo_model):
    net = NETS[name]()
    before = pp.to_json(net)
    ours = runpp(net, trafo_model=trafo_model, tolerance_pu=1e-10, max_iterations=30)
    assert pp.to_json(net) == before
    solve_pandapower(net, trafo_model=trafo_model, voltage_depend_loads=False)
    columns = {
        "res_bus": {"vm_pu": 1e-8, "va_degree": 1e-6},
        "res_line": {
            "p_from_mw": 1e-5, "q_from_mvar": 1e-5, "p_to_mw": 1e-5, "q_to_mvar": 1e-5,
            "pl_mw": 1e-5, "ql_mvar": 1e-5, "i_ka": 1e-6, "loading_percent": 1e-4,
        },
        "res_trafo": {
            "p_hv_mw": 1e-5, "q_hv_mvar": 1e-5, "p_lv_mw": 1e-5, "q_lv_mvar": 1e-5,
            "pl_mw": 1e-5, "ql_mvar": 1e-5, "i_hv_ka": 1e-6, "i_lv_ka": 1e-6, "loading_percent": 1e-4,
        },
        "res_trafo3w": {
            "p_hv_mw": 1e-5, "q_hv_mvar": 1e-5, "p_mv_mw": 1e-5, "q_mv_mvar": 1e-5, "p_lv_mw": 1e-5,
            "q_lv_mvar": 1e-5, "pl_mw": 1e-5, "ql_mvar": 1e-5, "i_hv_ka": 1e-6, "i_mv_ka": 1e-6,
            "i_lv_ka": 1e-6, "loading_percent": 1e-4,
        } if len(net.trafo3w) else {},
        "res_ext_grid": {"p_mw": 1e-5, "q_mvar": 1e-5},
        "res_gen": {"p_mw": 1e-5, "q_mvar": 1e-5},
    }  # fmt: skip
    for table, tolerances in columns.items():
        theirs = net[table]
        assert list(getattr(ours, table).index) == list(theirs.index)
        for column, tolerance in tolerances.items():
            np.testing.assert_allclose(
                getattr(ours, table)[column], theirs[column], rtol=0, atol=tolerance, err_msg=column
            )


LIMITED = ["case39", "case118", "case_illinois200", "example_simple"]
UNLIMITED = ["case14", "case30", "case57", "mv_oberrhein", "create_cigre_network_mv"]


@pytest.mark.parametrize("name", LIMITED + UNLIMITED)
def test_reactive_limits_as_in_pandapower(name):
    net = getattr(nw, name)()
    ours = runpp(net, enforce_q_lims=True, tolerance_pu=1e-10, max_iterations=30)
    solve_pandapower(net, enforce_q_lims=True)
    np.testing.assert_allclose(ours.res_bus.vm_pu, net.res_bus.vm_pu, rtol=0, atol=1e-7)
    np.testing.assert_allclose(ours.res_bus.va_degree, net.res_bus.va_degree, rtol=0, atol=1e-5)
    free = runpp(getattr(nw, name)(), tolerance_pu=1e-10, max_iterations=30)
    changed = (free.res_bus.vm_pu - ours.res_bus.vm_pu).abs().max() > 1e-6
    assert changed == (name in LIMITED)


def test_options_stored_in_the_net_are_used():
    net = nw.case118()
    pp.set_user_pf_options(net, enforce_q_lims=True, trafo_model="pi", switch_rx_ratio=1)
    ours = runpp(net)
    assert ours.case.notes == ["options stored in the net that are not used: switch_rx_ratio"]
    solve_pandapower(net)
    np.testing.assert_allclose(ours.res_bus.vm_pu, net.res_bus.vm_pu, rtol=0, atol=1e-7)


@pytest.mark.parametrize("make", [nw.mv_oberrhein, nw.create_cigre_network_mv])
def test_areas_without_supply_have_no_result(make):
    dead = 0
    for line in make().line.index[:20]:
        net = make()
        net.line.loc[line, "in_service"] = False
        ours = runpp(net, tolerance_pu=1e-10, max_iterations=30)
        solve_pandapower(net)
        dead += int(net.res_bus.vm_pu.isna().any())
        np.testing.assert_allclose(ours.res_bus.vm_pu, net.res_bus.vm_pu, rtol=0, atol=1e-7)
        np.testing.assert_allclose(
            ours.res_line.p_from_mw.fillna(0), net.res_line.p_from_mw.fillna(0), rtol=0, atol=1e-5
        )
    assert dead


def test_screening_names_the_elements_of_the_net():
    net = nw.example_multivoltage()
    case = from_pandapower(net)
    table = case.screen("all")
    assert len(table) == sum(b["in_service"] for b in case.network.to_dict()["branches"]) + sum(
        g["in_service"] for g in case.network.to_dict()["generators"]
    )
    one = case.screen([("line", 2), ("trafo", 0), {"branches": [0, 1], "name": "both"}])
    assert one.outage[0] == f"line 2 ({net.line.name[2]})"
    assert one.outage[1] == f"trafo 0 ({net.trafo.name[0]})"
    group = case.screen([[("line", 2), ("gen", 0)], [0, 1]])
    assert group.outage[0].startswith("line 2 (") and " + gen 0" in group.outage[0]
    assert group.vm_min_pu[1] == one.vm_min_pu[2]
    with pytest.raises(ValueError, match="no line 99"):
        case.screen([("line", 99)])
    with pytest.raises(ValueError, match="no line 99"):
        case.screen([[("line", 2), ("line", 99)]])
    # The same outage in pandapower itself.
    net.line.loc[2, "in_service"] = False
    solve_pandapower(net)
    assert one.vm_min_pu[0] == pytest.approx(net.res_bus.vm_pu.min(), abs=1e-6)
    assert net.res_bus.vm_pu[one.vm_min_bus[0]] == pytest.approx(one.vm_min_pu[0], abs=1e-6)
    ours = case.solve()
    for element, k in {e: k for k, e in enumerate(case.generators)}.items():
        if element[0] == "gen":
            assert ours.res_gen.p_mw[element[1]] == pytest.approx(ours.result.generators["p_mw"][k])


def test_a_missing_bus_is_named():
    net = nw.case9()
    net.load.loc[1, "bus"] = 77
    with pytest.raises(ValueError, match="load 1: bus is 77, which is not in net.bus"):
        runpp(net)


CORPUS = VALIDATION / "corpus.json"
CASES = json.loads(CORPUS.read_text())["cases"] if CORPUS.exists() else []


@pytest.mark.parametrize("entry", CASES, ids=[c["id"] for c in CASES])
def test_export_and_round_trip_on_the_corpus(entry):
    tol = json.loads(CORPUS.read_text())["tolerances"]["ac"]
    ref = json.loads((VALIDATION / entry["reference"]).read_text())["ac"]
    original = openflux.load(VALIDATION / entry["path"])
    net = to_pandapower(original)
    back = from_pandapower(net, calculate_voltage_angles=True)
    assert back.notes == []
    result = openflux.solve(back.network, tolerance_pu=1e-10, max_iterations=30)
    assert result.converged == ref["converged"]
    if not ref["converged"]:
        return
    solve_pandapower(net, calculate_voltage_angles=True)
    energized = net.bus.in_service.to_numpy()
    expected_vm = np.array(ref["bus"]["vm_pu"])[energized]
    expected_va = np.array(ref["bus"]["va_deg"])[energized]
    returned = back.results(result).res_bus
    for solved in (net.res_bus, returned):
        assert list(solved.index) == ref["bus"]["id"]
        assert np.abs(solved.vm_pu[energized] - expected_vm).max() <= tol["vm_pu"]
        turn = (solved.va_degree[energized] - expected_va + 180) % 360 - 180
        assert np.abs(turn).max() <= tol["va_deg"]


def small():
    net = pp.create_empty_network()
    a, b = pp.create_buses(net, 2, vn_kv=20)
    pp.create_ext_grid(net, a)
    pp.create_line_from_parameters(net, a, b, 1, 0.1, 0.1, 0, 1)
    pp.create_load(net, b, 1, 0.2)
    return net


def test_unsupported_elements_are_reported():
    net = small()
    pp.create_svc(net, 1, 1, -10, 1.0, 144)
    pp.create_impedance(net, 0, 1, rft_pu=0.1, xft_pu=0.1, rtf_pu=0.2, xtf_pu=0.1, sn_mva=1)
    with pytest.raises(UnsupportedElementsError) as error:
        from_pandapower(net)
    assert error.value.elements["svc"] == 1 and len(error.value.elements) == 2
    case = from_pandapower(net, ignore_unsupported=True)
    assert [n for n in case.notes if n.startswith("left out: 1 ")] == case.notes[:2]
    assert case.solve().result.converged


def test_differences_are_noted():
    net = small()
    net.load["const_z_p_percent"] = 50.0
    pp.create_storage(net, 1, p_mw=0.5, max_e_mwh=1)
    notes = " ".join(from_pandapower(net).notes)
    assert "voltage-dependent" in notes and "storage" in notes


def test_loads_keep_their_rows_and_fused_buses_share_a_number():
    net = small()
    c = pp.create_bus(net, 20)
    pp.create_switch(net, 1, c, et="b")
    pp.create_load(net, c, 3, 1, scaling=0.5, in_service=False)
    case = from_pandapower(net)
    assert case.buses.tolist() == [0, 1, 1]
    assert [load["p_mw"] for load in case.network.to_dict()["loads"]] == [1, 1.5]


def test_no_solution_raises():
    net = small()
    net.load["p_mw"] = 1e5
    with pytest.raises(openflux.NotConvergedError):
        runpp(net)


def test_matrices_agree_with_pypower():
    """pandapower carries PYPOWER's makePTDF, makeLODF and makeYbus."""
    from openflux.matrices import admittance, lodf, ptdf
    from pandapower.pypower.makeLODF import makeLODF
    from pandapower.pypower.makePTDF import makePTDF
    from pandapower.pypower.makeYbus import makeYbus

    types = {"pq": 1, "pv": 2, "slack": 3, "isolated": 4}
    compared = 0
    for path in sorted((VALIDATION / "cases" / "pglib").glob("*.m")):
        net = openflux.load(path)
        case = net.to_dict()
        buses, branches = case["buses"], case["branches"]
        slack = [i for i, b in enumerate(buses) if b["kind"] == "slack"]
        if len(slack) != 1 or not all(b["in_service"] for b in branches):
            continue
        at = {b["id"]: i for i, b in enumerate(buses)}
        bus = np.zeros((len(buses), 13))
        bus[:, 0] = range(len(buses))
        bus[:, 1] = [types[b["kind"]] for b in buses]
        for shunt in case["shunts"]:
            if shunt["in_service"]:
                bus[at[shunt["bus"]], 4:6] += shunt["g_mw"], shunt["b_mvar"]
        # pandapower adds columns for unsymmetrical branches to those of PYPOWER.
        branch = np.zeros((len(branches), 40))
        for row, b in zip(branch, branches):
            row[:5] = at[b["from"]], at[b["to"]], b["r_pu"], b["x_pu"], b["b_pu"]
            row[8:11] = b["tap_ratio"], b["phase_shift_deg"], 1
        reference = makePTDF(net.base_mva, bus, branch, slack[0], using_sparse_solver=True)
        np.testing.assert_allclose(ptdf(net), reference, atol=1e-11)
        ours = lodf(net)
        meshed = ~np.isnan(ours).any(axis=0)
        with np.errstate(all="ignore"):
            theirs = makeLODF(branch, reference)
        np.testing.assert_allclose(ours[:, meshed], theirs[:, meshed], atol=1e-10)
        for a, b in zip(admittance(net), makeYbus(net.base_mva, bus, branch.astype(complex))):
            assert abs(a - b).max() <= 1e-12 * abs(b).max()
        compared += 1
    assert compared >= 20


def profiles_of(net, steps, seed=1):
    """Made-up values around those of the net, for everything that can change."""
    rng = np.random.default_rng(seed)
    index = pd.RangeIndex(100, 100 + steps)
    keys = [(e, c) for e in ("load", "sgen", "storage") for c in ("p_mw", "q_mvar")] + [("gen", "p_mw")]
    return {
        (element, column): pd.DataFrame(
            net[element][column].fillna(0.0).to_numpy() * rng.uniform(0.6, 1.1, (steps, len(net[element]))),
            index=index,
            columns=net[element].index,
        )
        for element, column in keys
        if len(net[element])
    }


def test_a_time_series_equals_one_power_flow_per_step():
    net = nw.example_multivoltage()
    pp.create_storage(net, net.load.bus.iloc[0], p_mw=0.5, max_e_mwh=1.0, q_mvar=0.1, scaling=0.5)
    net.load.loc[net.load.index[1], "in_service"] = False
    net.load.loc[net.load.index[2], "scaling"] = 0.7
    net.sgen.loc[net.sgen.index[0], "in_service"] = False
    before = net.load.copy()
    profiles = profiles_of(net, 6)
    assert set(profiles) == {(e, c) for e in ("load", "sgen", "storage") for c in ("p_mw", "q_mvar")} | {("gen", "p_mw")}
    log = [
        ("res_bus", "vm_pu"), ("res_bus", "va_degree"), ("res_line", "loading_percent"), ("res_line", "pl_mw"),
        ("res_trafo", "loading_percent"), ("res_trafo3w", "loading_percent"), ("res_trafo3w", "i_mv_ka"),
        ("res_ext_grid", "p_mw"), ("res_gen", "q_mvar"),
    ]  # fmt: skip
    ours = run_timeseries(net, profiles, log_variables=log)
    assert ours.converged.all() and list(ours.converged.index) == list(range(100, 106))
    pd.testing.assert_frame_equal(net.load, before)
    for step in ours.converged.index:
        for (element, column), table in profiles.items():
            net[element][column] = table.loc[step]
        solve_pandapower(net)
        for table, column in log:
            expected = net[table][column]
            got = ours[f"{table}.{column}"].loc[step]
            assert list(got.index) == list(expected.index)
            assert got.to_numpy() == pytest.approx(expected.to_numpy(float), abs=1e-5, nan_ok=True), (table, column)

    some = run_timeseries(net, profiles, [103, 101])
    assert some["res_bus.vm_pu"].loc[101].to_numpy() == pytest.approx(
        ours["res_bus.vm_pu"].loc[101].to_numpy(), abs=1e-7, nan_ok=True
    )
    with pytest.raises(KeyError, match="log_variables"):
        some["res_line.pl_mw"]


def test_a_time_series_uses_the_controllers_of_the_net():
    from pandapower.control import ConstControl, DiscreteTapControl
    from pandapower.timeseries import DFData

    net = nw.example_simple()
    profile = pd.DataFrame({"evening": [0.5, 1.0, 1.5], "wind": [0.2, 0.9, 0.0]})
    data = DFData(profile)
    load, sgen = net.load.index[0], net.sgen.index[0]
    ConstControl(net, "load", "p_mw", load, profile_name="evening", data_source=data, scale_factor=2.0)
    ConstControl(net, "sgen", "p_mw", [sgen], profile_name=["wind"], data_source=data)
    ours = run_timeseries(net, log_variables=[("res_bus", "vm_pu")])
    same = run_timeseries(
        net,
        {("load", "p_mw"): 2 * profile[["evening"]].set_axis([load], axis=1), ("sgen", "p_mw"): profile[["wind"]].set_axis([sgen], axis=1)},
        log_variables=[("res_bus", "vm_pu")],
    )
    pd.testing.assert_frame_equal(ours["res_bus.vm_pu"], same["res_bus.vm_pu"])
    net.load.loc[load, "p_mw"], net.sgen.loc[sgen, "p_mw"] = 2.0, 0.9
    solve_pandapower(net)
    assert ours["res_bus.vm_pu"].loc[1].to_numpy() == pytest.approx(net.res_bus.vm_pu.to_numpy(), abs=1e-6, nan_ok=True)

    DiscreteTapControl(net, net.trafo.index[0], 0.98, 1.02)
    with pytest.raises(ValueError, match="DiscreteTapControl"):
        run_timeseries(net)


def test_a_time_series_says_what_is_wrong_with_the_profiles():
    net = nw.example_simple()
    load = net.load.index[0]
    ok = pd.DataFrame({load: [1.0, 2.0]})
    for profiles, message in (
        ({}, "no profiles"),
        ({("line", "in_service"): ok}, "line.in_service is not supported"),
        ({("load", "p_mw"): ok.set_axis([99], axis=1)}, "no load 99"),
        ({("load", "p_mw"): ok, ("load", "q_mvar"): ok.iloc[:1]}, "no time step 1"),
        ({("load", "p_mw"): pd.DataFrame({load: [1.0, np.nan]})}, "load.p_mw is nan at time step 1"),
    ):
        with pytest.raises(ValueError, match=message):
            run_timeseries(net, profiles)
    with pytest.raises(ValueError, match="no ConstControl"):
        run_timeseries(net)
    with pytest.raises(ValueError, match="res_bus.p_mw is not a result"):
        run_timeseries(net, {("load", "p_mw"): ok}, log_variables=[("res_bus", "p_mw")])
    with pytest.warns(UserWarning, match="1 of 2 time steps have no solution"):
        result = run_timeseries(net, {("load", "p_mw"): pd.DataFrame({load: [1.0, 1e5]})})
    assert list(result.converged) == [True, False]
    assert result["res_line.loading_percent"].loc[1].isna().all()


def test_a_time_series_does_not_need_a_solution_for_the_net_itself():
    net = nw.example_simple()
    load = net.load.index[0]
    small = float(net.load.p_mw[load])
    profiles = {("load", "p_mw"): pd.DataFrame({load: [small]})}
    expected = run_timeseries(net, profiles)["res_bus.vm_pu"]
    net.load.loc[load, "p_mw"] = 1e5
    assert np.allclose(run_timeseries(net, profiles)["res_bus.vm_pu"], expected, atol=1e-8, equal_nan=True)
