"""Exchange with pandapower, checked against pandapower's own power flow."""

import copy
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
    capacity_timeseries,
    from_pandapower,
    run_timeseries,
    screen_timeseries,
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


@pytest.mark.parametrize("name", NETS)
def test_a_saved_net_opens_with_the_same_voltages(name, tmp_path):
    """``openflux.load`` reads the file of ``pandapower.to_json`` by itself, as the browser and the command do."""
    net = NETS[name]()
    pp.to_json(net, str(tmp_path / "net.json"))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        network = openflux.load(tmp_path / "net.json")
    result = openflux.solve(network, tolerance_pu=1e-9, max_iterations=30)
    solve_pandapower(net)
    ours = pd.DataFrame(result.buses).set_index("id")
    theirs = net.res_bus[net.res_bus.vm_pu.notna() & net.res_bus.index.isin(ours.index)]
    assert 3 * len(theirs) > len(net.bus)  # the others are joined with one of these, or have no supply
    ours = ours.loc[theirs.index]
    np.testing.assert_allclose(ours.vm_pu, theirs.vm_pu, rtol=0, atol=1e-8)
    apart = np.remainder(ours.va_deg - theirs.va_degree + 180, 360) - 180
    np.testing.assert_allclose(apart, 0, rtol=0, atol=1e-6)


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
    pp.set_user_pf_options(net, enforce_q_lims=True, trafo_model="pi", max_iteration=30, mine=1)
    ours = runpp(net)
    assert ours.case.notes == ["options stored in the net that are not used: mine"]
    del net.user_pf_options["mine"]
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


@pytest.mark.parametrize("name", ["case118", "mv_oberrhein", "example_multivoltage"])
def test_printed_results_are_short_and_use_the_numbers_of_the_net(name):
    net = getattr(nw, name)()
    result = runpp(net)
    lines = str(result).splitlines()
    vm = result.res_bus.vm_pu
    assert f"{vm.min():.3f} pu at bus {vm.idxmin()} to" in lines[3]
    tables = [t for t in (result.res_line, result.res_trafo, result.res_trafo3w) if len(t)]
    assert f"at most {max(t.loading_percent.max() for t in tables):.1f} %" in lines[4]
    assert ("shunts" in lines[2]) == (name != "case118")
    assert len(repr(result)) < 200 and len(repr(result.case)) < 200


def test_screening_names_the_elements_of_the_net():
    net = nw.example_multivoltage()
    case = from_pandapower(net)
    table = case.screen("all")
    tables = ("line", "trafo", "trafo3w", "impedance", "ext_grid", "gen", "sgen")
    assert len(table) == sum(int(net[t].in_service.sum()) for t in tables)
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
    net.line["max_loading_percent_nminus1"] = 120.0
    notes = " ".join(from_pandapower(net).notes)
    for text in ("voltage-dependent loads next to other loads or generation: 1.", "storage", "0.9 to 1.1 pu", "nminus1"):
        assert text in notes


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
    from pandapower.control import ConstControl, ContinuousTapControl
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

    ContinuousTapControl(net, net.trafo.index[0], 1.0)
    with pytest.raises(ValueError, match="ContinuousTapControl"):
        run_timeseries(net)


def test_outages_in_every_time_step_equal_pandapower():
    net = nw.example_multivoltage()
    profiles = profiles_of(net, 3)
    outages = [("line", 0), ("line", 5), ("trafo", 1), [("line", 1), ("line", 2)]]
    result = screen_timeseries(net, profiles, outages=outages)
    assert "4 outages in 3 time steps" in repr(result)
    assert list(result.secure.index) == [100, 101, 102]
    assert result.secure.columns[3].startswith("line 1") and " + line 2" in result.secure.columns[3]
    highest = pd.DataFrame(index=result.steps.index, columns=range(4), dtype=float)
    for step in result.steps.index:
        now = copy.deepcopy(net)
        for (element, column), table in profiles.items():
            now[element][column] = table.loc[step]
        for k, outage in enumerate(outages):
            out = copy.deepcopy(now)
            for element, i in outage if isinstance(outage, list) else [outage]:
                out[element].loc[i, "in_service"] = False
            pp.runpp(out)
            tables = (out.res_line, out.res_trafo, out.res_trafo3w)
            highest.loc[step, k] = np.nanmax([t.loading_percent.max() for t in tables])
    np.testing.assert_allclose(result.loading_percent, highest, atol=0.05)
    steps = result.steps
    np.testing.assert_allclose(steps.max_loading_percent, result.loading_percent.max(axis=1))
    assert list(steps.outage) == list(result.loading_percent.idxmax(axis=1))
    assert (steps.not_secure == (~result.secure).sum(axis=1)).all()
    assert (steps.with_violations == (result.violations > 0).sum(axis=1)).all()
    top = result.summary.iloc[0]
    assert top.max_loading_percent == pytest.approx(steps.max_loading_percent.max())
    assert top["at"] == steps.max_loading_percent.idxmax()
    assert top.outage == steps.outage[top["at"]]
    assert (result.summary.steps_overloaded == (result.worst_loading_percent > 100).sum()[result.summary.index]).all()

    every = screen_timeseries(net, profiles, [101])
    assert every.secure.shape == (1, len(net.line) + len(net.trafo) + len(net.trafo3w) + len(net.impedance))
    for wrong in ("all", [("sgen", int(net.sgen.index[1]))]):
        with pytest.raises(ValueError, match="static generators with a profile"):
            screen_timeseries(net, profiles, outages=wrong)


def test_dc_lines_hold_their_voltages_and_transfer():
    net = nw.case9()
    pp.create_dcline(net, 4, 8, p_mw=50, loss_percent=2, loss_mw=0.5, vm_from_pu=1.0, vm_to_pu=1.01)
    pp.create_dcline(net, 5, 7, p_mw=-20, loss_percent=0, loss_mw=0, vm_from_pu=1.0, vm_to_pu=1.0)
    net.dcline.loc[1, "in_service"] = False
    ours = runpp(net)
    pp.runpp(net)
    for table in ("res_bus", "res_line", "res_gen", "res_ext_grid"):
        got = getattr(ours, table)
        assert list(got.index) == list(net[table].index)
        for column in got:
            assert got[column].to_numpy() == pytest.approx(net[table][column].to_numpy(), abs=1e-5)
    case = ours.case
    assert [k for k, e in enumerate(case.generators) if e == ("dcline", 0)] == [3, 4]
    assert "2 DC lines are two generators each" in case.notes
    lost = case.screen([("dcline", 0), ("gen", 0)], lost_generation="share")
    without = copy.deepcopy(net)
    without.dcline.loc[0, "in_service"] = False
    pp.runpp(without)
    assert lost.vm_min_pu[0] == pytest.approx(without.res_bus.vm_pu.min(), abs=1e-3)
    profile = {("load", "p_mw"): pd.DataFrame({0: [90.0, 100.0]})}
    year = run_timeseries(net, profile, log_variables=[("res_bus", "vm_pu")])
    net.load.loc[0, "p_mw"] = 100.0
    pp.runpp(net)
    assert year["res_bus.vm_pu"].loc[1].to_numpy() == pytest.approx(net.res_bus.vm_pu.to_numpy(), abs=1e-7)


def test_a_static_generator_that_is_cut_off_is_no_lost_load():
    net = nw.example_simple()
    bus = pp.create_bus(net, 20.0)
    line = pp.create_line(net, int(net.load.bus.iloc[0]), bus, 1.0, "NA2XS2Y 1x240 RM/25 12/20 kV")
    wind = pp.create_sgen(net, bus, p_mw=1.0, q_mvar=0.1)
    profiles = {("sgen", "p_mw"): pd.DataFrame({wind: [0.5, 1.0, 3.0]})}
    result = screen_timeseries(net, profiles, outages=[("line", int(line))])
    assert result.secure.to_numpy().all() and result.violations.to_numpy().max() == 0
    pp.create_load(net, bus, p_mw=0.1)
    assert not screen_timeseries(net, profiles, outages=[("line", int(line))]).secure.to_numpy().any()


def test_a_three_winding_transformer_is_one_outage():
    net = nw.example_multivoltage()
    pp.create_xward(net, 5, 1, 0.5, 0.1, 0.1, 0.1, 0.1, 1.0)
    case = from_pandapower(net)
    table = case.screen()
    assert list(table.outage).count("trafo3w 0 (HV-MV-MV-Trafo)") == 1
    assert len(table) == len(net.line) + len(net.trafo) + len(net.trafo3w) + len(net.impedance)
    row = table[table.outage.str.startswith("trafo3w")].iloc[0]
    alone = case.screen([("trafo3w", 0)]).iloc[0]
    assert row.max_loading_percent == alone.max_loading_percent and row.secure == alone.secure
    result = screen_timeseries(net, {("load", "p_mw"): net.load[["p_mw"]].T.set_axis([0])})
    assert result.worst_loading_percent.columns.is_unique
    assert len(result.summary) == len(net.line) + len(net.trafo) + len(net.trafo3w) + len(net.impedance)


def test_the_reactive_limits_stored_in_the_net_count_in_every_study():
    net = nw.case30()
    net.load.p_mw *= 1.4
    net.load.q_mvar *= 1.8
    pp.set_user_pf_options(net, enforce_q_lims=True)
    pp.runpp(net)
    expected = net.res_bus.vm_pu.to_numpy()
    profile = {("load", "p_mw"): net.load[["p_mw"]].T.set_axis([7])}
    assert from_pandapower(net).solve().res_bus.vm_pu.to_numpy() == pytest.approx(expected, abs=1e-6)
    assert run_timeseries(net, profile)["res_bus.vm_pu"].loc[7].to_numpy() == pytest.approx(expected, abs=1e-6)
    free = run_timeseries(net, profile, enforce_q_lims=False)["res_bus.vm_pu"].loc[7]
    assert abs(free.to_numpy() - expected).max() > 1e-3
    record = run_timeseries(net, profile).reproducibility
    defaults = {"tolerance_pu": 1e-8, "max_iterations": 10, "flat_start": False}
    assert record["options"] == defaults | {"enforce_q_limits": True, "distributed_slack": False}
    other = {("load", "p_mw"): profile["load", "p_mw"] * 1.01}
    again = run_timeseries(net, other).reproducibility
    assert again["profile_hash"] != record["profile_hash"]


def test_controllers_are_run_in_their_order_or_named():
    from pandapower.control import ConstControl, ContinuousTapControl
    from pandapower.timeseries import DFData, OutputWriter
    from pandapower.timeseries import run_timeseries as pandapower_series

    net = nw.example_simple()
    loads = list(net.load.index)
    data = DFData(pd.DataFrame({"a": [1.0, 2.0], "b": [5.0, 6.0]}))
    ConstControl(net, "load", "p_mw", loads, profile_name="a", data_source=data, level=1)
    ConstControl(net, "load", "p_mw", loads[0], profile_name="b", data_source=data, level=0)
    ours = run_timeseries(net)["res_bus.vm_pu"]
    writer = OutputWriter(net, output_path=None, log_variables=[("res_bus", "vm_pu")])
    pandapower_series(net, range(2), verbose=False)
    assert ours.to_numpy() == pytest.approx(writer.output["res_bus.vm_pu"].to_numpy(float), abs=1e-7, nan_ok=True)

    profile = {("load", "p_mw"): pd.DataFrame({loads[0]: [1.0]})}
    with pytest.warns(UserWarning, match="ConstControl controllers of the net are not used"):
        run_timeseries(net, profile)
    ContinuousTapControl(net, int(net.trafo.index[0]), 1.0)
    for profiles in (None, profile):
        with pytest.raises(ValueError, match=r"\(ContinuousTapControl\) cannot be run"):
            run_timeseries(net, profiles)
    with pytest.warns(UserWarning, match="the net is used as it is"):
        run_timeseries(net, ignore_unsupported=True)


def test_a_time_series_says_what_is_wrong_with_the_profiles():
    net = nw.example_simple()
    load = net.load.index[0]
    ok = pd.DataFrame({load: [1.0, 2.0]})
    for profiles, message in (
        ({}, "no profiles"),
        ({("line", "in_service"): ok}, "line.in_service is not supported"),
        ({("load", "p_mw"): ok.set_axis([99], axis=1)}, "column 99, which is not in the index of net.load"),
        ({("load", "p_mw"): ok, ("load", "q_mvar"): ok.iloc[:1]}, "no time step 1"),
        ({("load", "p_mw"): ok.iloc[:1], ("load", "q_mvar"): ok}, "load.p_mw has no time step 1, but"),
        ({("load", "p_mw"): pd.DataFrame({load: [1.0, np.nan]})}, "load.p_mw is nan at time step 1"),
        ({("load", "p_mw"): ok.rename(columns=str)}, "column 0 .as text"),
        ({("load", "p_mw"): ok.astype(object).replace(2.0, "two")}, f"not numbers, for load {load}"),
        ({("load", "p_mw"): ok.set_axis([3, 3])}, "the time step 3 twice"),
    ):
        with pytest.raises(ValueError, match=message):
            run_timeseries(net, profiles)
    with pytest.raises(ValueError, match="no ConstControl"):
        run_timeseries(net)
    with pytest.raises(ValueError, match="res_bus.p_mw is not a result"):
        run_timeseries(net, {("load", "p_mw"): ok}, log_variables=[("res_bus", "p_mw")])
    with pytest.raises(ValueError, match="there is i_hv_ka, i_lv_ka, loading_percent"):
        run_timeseries(net, {("load", "p_mw"): ok}, log_variables=[("res_trafo", "p_mw")])
    with pytest.raises(ValueError, match="time_steps is empty"):
        run_timeseries(net, {("load", "p_mw"): ok}, [])
    none = run_timeseries(net, {("load", "p_mw"): ok}, log_variables=[("res_trafo3w", "loading_percent")])
    assert none["res_trafo3w.loading_percent"].shape == (2, 0)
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


def test_capacity_holds_in_pandapower():
    def net_with(mw=0.0, bus=None):
        net = nw.mv_oberrhein()
        net.trafo.pfe_kw = 0.0  # not part of the loading of a transformer in OpenFlux
        if bus is not None:
            pp.create_load(net, bus, p_mw=mw, q_mvar=0.2 * mw)
        return net

    def within_limits(net):
        pp.runpp(net, tolerance_mva=1e-8, numba=False)
        loading = max(net.res_line.loading_percent.max(), net.res_trafo.loading_percent.max())
        return loading <= 100 and net.res_bus.vm_pu.between(0.9, 1.1).all()

    table = from_pandapower(net_with()).capacity("load", q_per_p=0.2)
    assert within_limits(net_with())
    assert set(table.index) == set(net_with().bus.index)
    for bus in table.index[::30]:
        mw = table.max_mw[bus]
        assert within_limits(net_with(mw, bus)), bus
        assert not table.limit[bus] or not within_limits(net_with(1.0012 * mw, bus)), bus


def test_capacity_in_time_steps_equals_that_of_each_step():
    net = nw.mv_oberrhein()
    profiles = profiles_of(net, 3)
    buses = [143, 58, 39]
    result = capacity_timeseries(net, profiles, buses=buses, outages=[("line", 193)], max_mw=200)
    assert repr(result) == "<TimeseriesCapacity: 3 buses in 3 time steps>"
    assert list(result.max_mw.columns) == buses and list(result.max_mw.index) == [100, 101, 102]
    for step in result.max_mw.index:
        now = copy.deepcopy(net)
        for (element, column), table in profiles.items():
            now[element][column] = table.loc[step]
        alone = from_pandapower(now).capacity(buses=buses, outages=[("line", 193)], max_mw=200)
        np.testing.assert_allclose(result.max_mw.loc[step], alone.max_mw, rtol=1e-6)
        assert list(result.limit.loc[step]) == list(alone.limit)
        assert list(result.outage.loc[step]) == list(alone.outage)
    # Bus 58 is at the grid above, where nothing sets a limit.
    assert (result.max_mw[[143, 39]].nunique() == 3).all()
    assert (result.max_mw[58] == 200).all() and (result.limit[58] == "").all()
    assert result.reproducibility["study"] == "capacity_timeseries"
    assert capacity_timeseries(net, profiles, [101], buses=[58]).max_mw.shape == (1, 1)


def test_capacity_names_the_elements_of_the_net():
    case = from_pandapower(nw.mv_oberrhein())
    table = case.capacity(buses=[143, 147], outages=[("line", 193)])
    assert list(table.index) == [143, 147]
    assert table.limit[147] == "voltage at bus 147"
    assert table.outage[147].startswith("line 193")
    assert case.capacity(buses=[143]).limit[143].startswith("line 177")


def contingency_nets():
    split = nw.example_multivoltage()  # with a three-winding transformer, open switches and parts that lose supply
    lossless = nw.example_multivoltage()
    for table in (lossless.trafo, lossless.trafo3w):
        table[["pfe_kw", "i0_percent"]] = 0.0
    generator_part = nw.case9()
    pp.create_bus(generator_part, 345.0, index=50)
    pp.create_line_from_parameters(generator_part, 4, 50, 10, 0.1, 0.5, 5, 1, index=77)
    pp.create_gen(generator_part, 50, 20, vm_pu=1.0)  # on its own after the outage of line 77
    return {"case14": nw.case14(), "multivoltage": split, "no iron losses": lossless, "generator part": generator_part, "oberrhein": nw.mv_oberrhein()}


@pytest.mark.parametrize("name", ["case14", "multivoltage", "no iron losses", "generator part", "oberrhein"])
def test_run_contingency_is_that_of_pandapower(name):
    from pandapower.contingency import run_contingency as reference
    from openflux.pandapower import run_contingency

    ours = contingency_nets()[name]
    for table in ("line", "trafo", "trafo3w"):
        ours[table]["max_loading_percent"] = 60.0
    ours.line["max_loading_percent_nminus1"] = 70.0
    theirs = copy.deepcopy(ours)
    cases = {t: {"index": ours[t].index} for t in ("line", "trafo", "trafo3w") if len(ours[t])}
    found, expected = run_contingency(ours, cases), reference(theirs, cases)
    assert set(found) == set(expected)
    first = ("line", ours.line.index[0])
    for table, columns in expected.items():
        assert set(found[table]) == set(columns)
        for column, values in columns.items():
            if column in ("cause_element", "cause_index"):
                continue
            # The iron losses of a transformer that is out stay at its bus.
            percent, pu = (1e-2, 1e-5) if name == "multivoltage" else (1e-4, 1e-8)
            np.testing.assert_allclose(found[table][column], values, rtol=0, atol=percent if "loading" in column else pu)
        if table == "bus":
            continue
        pairs = zip(columns["index"], zip(found[table]["cause_element"], found[table]["cause_index"], strict=True),
                    zip(columns["cause_element"], columns["cause_index"], strict=True), strict=True)  # fmt: skip
        for index, cause, other in pairs:
            # pandapower can name the first outage as the cause of its own loading.
            if cause != other and other != first:
                loadings = []
                for element, k in (cause, other):  # two outages with the same loading
                    theirs[element].at[k, "in_service"] = False
                    pp.runpp(theirs)
                    loadings.append(theirs["res_" + table].loading_percent.at[index])
                    theirs[element].at[k, "in_service"] = True
                assert loadings[0] == pytest.approx(loadings[1], abs=1e-6)
    for table in expected:
        assert list(ours["res_" + table].columns) == list(theirs["res_" + table].columns)
        assert ours[table].in_service.equals(contingency_nets()[name][table].in_service)
    assert ours.res_line.max_loading_percent.to_numpy() == pytest.approx(found["line"]["max_loading_percent"], nan_ok=True)


def test_run_contingency_without_a_solution_or_an_element():
    from openflux.pandapower import run_contingency

    net = nw.case9()
    net.load["p_mw"] *= 2.0
    pp.runpp(net)
    cases = {"line": {"index": net.line.index}}
    with pytest.warns(UserWarning, match="no solution without them: line"):
        found = run_contingency(net, cases, write_to_net=False)
    assert "max_loading_percent" not in net.res_line and np.isfinite(found["line"]["max_loading_percent"]).any()
    with pytest.raises(openflux.NotConvergedError, match="no solution without line"):
        run_contingency(net, cases, raise_errors=True)
    with pytest.raises(ValueError, match="no line 99"):
        run_contingency(net, {"line": {"index": [99]}})
    with pytest.raises(ValueError, match="no outages of 'gen'"):
        run_contingency(net, {"gen": {"index": [0]}})
    none = run_contingency(net, {}, write_to_net=False)
    assert np.isnan(none["bus"]["max_vm_pu"]).all() and (none["line"]["cause_index"] == -1).all()


def test_voltage_sensitivities_have_the_buses_of_the_net():
    pytest.importorskip("scipy")
    net = nw.create_cigre_network_mv(with_der="pv_wind")
    # Numbers that are not positions, and two buses that a switch joins.
    pp.toolbox.reindex_buses(net, {int(b): 100 - 3 * int(b) for b in net.bus.index})
    first, second = net.bus.index[4], net.bus.index[9]
    extra = pp.create_bus(net, net.bus.vn_kv[first])
    pp.create_switch(net, first, extra, et="b")
    case = from_pandapower(net)
    tables = case.voltage_sensitivities()
    assert tables.vm_q.index.equals(net.bus.index) and tables.vm_q.columns.equals(net.bus.index)
    assert tables.vm_q.at[second, extra] == tables.vm_q.at[second, first]
    h = 0.01
    for bus in (first, second):
        for name, vm, va in (("p_mw", tables.vm_p, tables.va_p), ("q_mvar", tables.vm_q, tables.va_q)):
            solved = []
            for change in (h, -h):
                changed = copy.deepcopy(net)
                pp.create_sgen(changed, bus, **{"p_mw": 0.0, "q_mvar": 0.0, name: change})
                pp.runpp(changed, tolerance_mva=1e-10, max_iteration=50)
                solved.append(changed.res_bus)
            slope = (solved[0] - solved[1]) / (2 * h)
            np.testing.assert_allclose(vm[bus], slope.vm_pu, atol=1e-7)
            np.testing.assert_allclose(va[bus], slope.va_degree, atol=1e-5)
    some = case.voltage_sensitivities(buses=[second, first])
    pd.testing.assert_frame_equal(some.vm_p, tables.vm_p[[second, first]])


@pytest.mark.parametrize("make", [lambda: nw.create_cigre_network_mv(with_der="pv_wind"), nw.example_multivoltage])
def test_flow_sensitivities_are_the_change_of_the_result_tables(make):
    pytest.importorskip("scipy")
    net = make()
    # One line more that is out of service, beside a line that stays, so that nothing loses its supply.
    line = net.line.iloc[2]
    out = pp.create_line_from_parameters(net, line.from_bus, line.to_bus, 1.0, 0.1, 0.1, 10.0, 1.0, in_service=False)
    net.line["df"] = 0.8
    case = from_pandapower(net)
    s = case.flow_sensitivities()
    elements = [(kind, int(i)) for kind in ("line", "trafo", "trafo3w") for i in net[kind].index]
    assert list(s.loading_p.index) == elements and s.loading_p.columns.equals(net.bus.index)
    assert not s.loading_p.loc[("line", out)].any()
    # The error of the difference falls with the square of the step; at 0.4 kV it takes a small one.
    h = 2e-4
    kinds = {"line": "from", "trafo": "hv", "trafo3w": "hv"}
    for bus in net.load.bus.unique()[[0, 3, -1]]:
        for name, p, q, loading, loss in (
            ("p_mw", s.p_p, s.q_p, s.loading_p, s.loss_p),
            ("q_mvar", s.p_q, s.q_q, s.loading_q, s.loss_q),
        ):
            solved = []
            for change in (h, -h):
                changed = copy.deepcopy(net)
                pp.create_sgen(changed, bus, **{"p_mw": 0.0, "q_mvar": 0.0, name: change})
                pp.runpp(changed, tolerance_mva=1e-10, max_iteration=50)
                solved.append(changed)
            more, less = solved
            lost = 0.0
            for kind, side in kinds.items():
                if net[kind].empty:
                    continue
                slope = (more[f"res_{kind}"] - less[f"res_{kind}"]).fillna(0.0) / (2 * h)
                lost += slope.pl_mw.sum()
                np.testing.assert_allclose(p[bus][kind], slope[f"p_{side}_mw"], atol=1e-5)
                np.testing.assert_allclose(q[bus][kind], slope[f"q_{side}_mvar"], atol=1e-5)
                np.testing.assert_allclose(loading[bus][kind], slope.loading_percent, rtol=1e-5, atol=1e-3)
            if make is not nw.example_multivoltage:
                assert loss[bus] == pytest.approx(lost, abs=1e-5)
    some = case.flow_sensitivities(elements=[elements[5], elements[0]], buses=[bus])
    pd.testing.assert_frame_equal(some.loading_p, s.loading_p.loc[[elements[5], elements[0]], [bus]])
    with pytest.raises(KeyError, match="the net has no line 999"):
        case.flow_sensitivities(elements=[("line", 999)])


def test_outages_and_limiting_elements_can_be_looked_up_in_the_net():
    net = nw.case_ieee30()
    net.line["max_i_ka"] = 0.3
    case = from_pandapower(net)
    table = case.screen([("line", 7), [("line", 1), ("gen", 0)]])
    assert list(table.outage_elements) == [(("line", 7),), (("line", 1), ("gen", 0))]
    kind, index = table.max_loading_element[0]
    lost = copy.deepcopy(net)
    lost.line.loc[7, "in_service"] = False
    pp.runpp(lost)
    assert lost[f"res_{kind}"].loading_percent[index] == pytest.approx(table.max_loading_percent[0], abs=0.05)

    steps = pd.DataFrame([net.load.p_mw * f for f in (0.8, 1.0)], index=["low", "high"])
    result = screen_timeseries(net, {("load", "p_mw"): steps}, outages=[("line", 7), ("line", 1)])
    assert result.outages == [(("line", 7),), (("line", 1),)]
    assert result.elements[0] == ("line", 0) and len(result.elements) == result.worst_loading_percent.shape[1]
    assert result.loading_at.shape == (2, 2)
    assert result.loading_at.iloc[1, 0] == case._label(table.max_loading_element[0])
    record = result.reproducibility
    assert record["options"]["tolerance_pu"] == 1e-8 and record["options"]["max_iterations"] == 10
    assert record["network_options"]["trafo_model"] == "t"


def test_draws_a_net_at_its_coordinates():
    net = nw.create_cigre_network_mv()
    case = from_pandapower(net)
    drawing = case.draw(openflux.solve(case.network))
    at = drawing.positions
    # The scale of longitudes is arbitrary; that of latitudes is not.
    y = {bus: json.loads(net.bus.geo[bus])["coordinates"][1] for bus in net.bus.index}
    assert all(at[case.buses[bus]][1] == pytest.approx(y[bus]) for bus in net.bus.index)
    # Three open switches: the line ends just before the bus.
    ends = {bus["id"] for bus in case.network.to_dict()["buses"]} - set(case.buses)
    assert len(ends) == 3
    switched = net.switch[~net.switch.closed]
    for end in ends:
        gaps = [np.hypot(*np.subtract(at[end], at[case.buses[bus]])) for bus in switched.bus]
        assert 0 < min(gaps) < 2
    assert case.draw(coordinates=False).positions != at

    # Without coordinates the places are calculated.
    net.bus["geo"] = None
    assert from_pandapower(net).draw().positions == case.draw(coordinates=False).positions


def test_draws_no_auxiliary_buses_without_a_branch():
    case = from_pandapower(nw.example_multivoltage())
    drawn = set(case.draw(openflux.solve(case.network)).positions)
    connected = {b[side] for b in case.network.to_dict()["branches"] for side in ("from", "to")}
    assert drawn == set(case.buses) | connected
    assert len(drawn) < len(case.network.to_dict()["buses"])


def test_a_saved_net_is_drawn_at_its_coordinates(tmp_path):
    net = nw.create_cigre_network_mv()
    pp.to_json(net, str(tmp_path / "net.json"))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        network = openflux.load(tmp_path / "net.json")
    ours, theirs = network.draw().positions, from_pandapower(net).draw().positions
    assert len(ours) == 18
    for bus in net.bus.index:
        assert ours[bus] == pytest.approx(theirs[bus])


def test_export_gives_every_shunt_the_voltage_of_its_own_bus():
    """Also with two shunts at a bus, and for the charging of transformers, which becomes shunts."""
    bus = {"kind": "pq", "vm_pu": 1.0, "va_deg": 0.0}
    transformer = {"r_pu": 0.001, "x_pu": 0.05, "b_pu": 0.04, "tap_ratio": 1.0}
    document = {
        "format": "openflux.network",
        "version": 0,
        "base_mva": 100.0,
        "buses": [
            bus | {"id": 1, "kind": "slack", "base_kv": 380.0},
            bus | {"id": 2, "base_kv": 110.0},
            bus | {"id": 3, "base_kv": 11.0},
        ],
        "branches": [transformer | {"from": 1, "to": 2}, transformer | {"from": 2, "to": 3}],
        "generators": [{"bus": 1, "p_mw": 0.0, "vm_setpoint_pu": 1.02}],
        "loads": [{"bus": 3, "p_mw": 20.0, "q_mvar": 5.0}],
        "shunts": [{"bus": b, "g_mw": 0.0, "b_mvar": q} for b, q in ((3, 4.0), (3, 6.0), (2, -8.0))],
    }
    ours = openflux.solve(openflux.Network.from_dict(document))
    net = to_pandapower(openflux.Network.from_dict(document))
    assert net.shunt.vn_kv.tolist() == net.bus.vn_kv.loc[net.shunt.bus].tolist()
    solve_pandapower(net)
    np.testing.assert_allclose(net.res_bus.vm_pu, ours.buses["vm_pu"], atol=1e-9)


@pytest.mark.parametrize("trafo_model", ["t", "pi"])
def test_a_branch_whose_ends_closed_switches_join(trafo_model):
    """It still draws its charging, and the current that a tap drives around."""
    net = pp.create_empty_network()
    for kv in (20.0, 20.0, 20.0, 20.0):
        pp.create_bus(net, kv)
    pp.create_ext_grid(net, 0, vm_pu=1.01)
    for a, b in ((0, 1), (1, 2), (2, 3)):
        pp.create_line_from_parameters(net, a, b, 2.0, 0.2, 0.3, 250.0, 0.4, g_us_per_km=3.0)
    pp.create_switch(net, 1, 2, "b")
    regulator = {"vk_percent": 6.0, "vkr_percent": 0.5, "pfe_kw": 5.0, "i0_percent": 0.2, "sn_mva": 10.0}
    tap = {"tap_pos": 1, "tap_neutral": 0, "tap_step_percent": 1.5, "tap_step_degree": 90.0, "tap_side": "hv"}
    pp.create_transformer_from_parameters(
        net, 1, 2, vn_hv_kv=20.0, vn_lv_kv=20.0, tap_changer_type="Ratio", **regulator, **tap
    )
    pp.create_load(net, 3, 3.0, 1.0)
    ours = runpp(net, trafo_model=trafo_model, tolerance_pu=1e-10)
    solve_pandapower(net, trafo_model=trafo_model)
    for table in ("res_bus", "res_line", "res_trafo", "res_ext_grid"):
        theirs = net[table]
        for column in getattr(ours, table).columns.intersection(theirs.columns):
            np.testing.assert_allclose(getattr(ours, table)[column], theirs[column], atol=1e-6, err_msg=column)


def test_a_wrong_kind_of_network_says_where_to_go():
    net = nw.case9()
    for function in (openflux.solve, openflux.screen, openflux.load):
        with pytest.raises(TypeError, match=r"openflux\.pandapower\.runpp\(net\)"):
            function(net)
    case = from_pandapower(net)
    for wrong in (case, case.network, "net.json"):
        with pytest.raises(TypeError, match="expected a pandapower net"):
            runpp(wrong)
    with pytest.raises(TypeError, match="give the .network"):
        to_pandapower(case)
    with pytest.raises(TypeError, match=r'\{\("load", "p_mw"\): df\}'):
        run_timeseries(net, pd.DataFrame({0: [1.0]}))


def test_a_feeder_with_solar_plants_is_not_out_of_balance():
    net = nw.create_cigre_network_mv(with_der="pv_wind")
    net.load["p_mw"] *= 100
    with pytest.raises(openflux.NotConvergedError) as error:
        runpp(net)
    assert "balance" not in str(error.value)


def test_the_identifiers_of_a_psse_file_are_in_the_net():
    case = openflux.load(VALIDATION.parent / "crates/openflux-io/tests/data/powermodels/case24.raw")
    doc, net = case.to_dict(), to_pandapower(case, f_hz=60)
    assert net.load.name.tolist() == [f"{e['bus']}-{e['id']}" for e in doc["loads"]]
    assert sorted(net.gen.name) == sorted(f"{e['bus']}-{e['id']}" for e in doc["generators"])
    assert sorted([*net.line.name, *net.trafo.name]) == sorted(f"{e['from']}-{e['to']}-{e['id']}" for e in doc["branches"])
    row = net.line[net.line.name == "15-21-2"].iloc[0]
    assert {row.from_bus, row.to_bus} == {15, 21}
    assert net.bus.area.tolist() == [bus.get("area", 1) for bus in doc["buses"]]
    assert to_pandapower(openflux.load("example:ieee14")).load.name.isna().all()


def test_the_summary_of_a_year_keeps_equal_loadings_in_the_order_of_the_net():
    labels = ["line 0", "line 1", "line 2"]
    table = pd.DataFrame([[80.0, 80.0 + 1e-12, 90.0]], columns=labels)
    none = pd.DataFrame()
    outage = pd.DataFrame([["", "", ""]], columns=labels)
    result = openflux.pandapower.TimeseriesScreening(none, none, none, none, table, outage, case=None, reproducibility={})
    assert list(result.summary.index) == ["line 2", "line 0", "line 1"]
