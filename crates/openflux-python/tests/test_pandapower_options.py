"""Options, limits and loads of a pandapower net that change its results: compared with pandapower."""

import copy
import warnings

import numpy as np
import openflux
import pytest

pp = pytest.importorskip("pandapower")
import pandapower.networks as nw
import pandas as pd
from openflux.pandapower import (
    capacity_timeseries,
    from_pandapower,
    run_contingency,
    run_outages,
    run_timeseries,
    runpp,
    screen_timeseries,
    to_pandapower,
)
from pandapower.contingency import run_contingency as contingency_pandapower

warnings.filterwarnings("ignore", module="pandapower")

SHARES = ("const_z_p_percent", "const_i_p_percent", "const_z_q_percent", "const_i_q_percent")
RESULTS = {
    "res_bus": {"vm_pu": 1e-8, "va_degree": 1e-6},
    "res_line": {"p_from_mw": 1e-5, "q_from_mvar": 1e-5, "loading_percent": 1e-4},
    "res_trafo": {"p_hv_mw": 1e-5, "loading_percent": 1e-4},
    "res_ext_grid": {"p_mw": 1e-5, "q_mvar": 1e-5},
    "res_gen": {"p_mw": 1e-5, "q_mvar": 1e-5},
}


def assert_same(ours, net):
    dependent = [c for c in SHARES if c in net.load]
    for table, columns in RESULTS.items():
        for column, tolerance in columns.items():
            found, expected = getattr(ours, table)[column], net[table][column]
            if column == "q_mvar" and table != "res_bus":
                # At buses with voltage-dependent loads pandapower takes their reactive power at 1 pu,
                # and its tables do not add up; see test_reactive_power_adds_up.
                buses = net.load.bus[net.load.in_service & (net.load[dependent] != 0).any(axis=1)]
                own = ~net[table.removeprefix("res_")].bus.isin(buses)
                found, expected = found[own], expected[own]
            np.testing.assert_allclose(found, expected, rtol=0, atol=tolerance, err_msg=f"{table}.{column}")


def solve_both(net, **options):
    ours = runpp(net, tolerance_mva=1e-9, max_iteration=30, **options)
    pp.runpp(net, tolerance_mva=1e-9, max_iteration=60, numba=False, **options)
    assert_same(ours, net)
    return ours


def two_buses(**load):
    net = pp.create_empty_network()
    a, b = pp.create_buses(net, 2, 20)
    pp.create_ext_grid(net, a)
    pp.create_line_from_parameters(net, a, b, 10, 0.3, 0.35, 0, 0.2, max_loading_percent=100)
    pp.create_load(net, b, 8, 2, **load)
    return net


def with_shares(net, seed=1):
    """Every load gets a voltage dependence of its own; loads that share a bus have the same."""
    rng = np.random.default_rng(seed)
    at = {bus: rng.dirichlet([1, 1, 1], 2) * 100 for bus in sorted(net.load.bus.unique())}
    for column, (power, kind) in zip(SHARES, ((0, 0), (0, 1), (1, 0), (1, 1)), strict=True):
        net.load[column] = [at[bus][power][kind] for bus in net.load.bus]
    return net


def test_a_load_of_constant_impedance_has_the_exact_solution():
    net = two_buses(const_z_p_percent=100, const_z_q_percent=100)
    impedance = 20**2 / np.conj(8 + 2j)
    exact = abs(impedance / (impedance + 3 + 3.5j))
    assert runpp(net).res_bus.vm_pu[1] == pytest.approx(exact, abs=1e-12)
    constant = runpp(net, voltage_depend_loads=False)
    assert constant.res_bus.vm_pu[1] == pytest.approx(runpp(two_buses()).res_bus.vm_pu[1], abs=1e-12)


@pytest.mark.parametrize("make", [nw.case9, nw.case118, nw.create_cigre_network_hv, nw.example_simple])
def test_voltage_dependent_loads_as_in_pandapower(make):
    net = with_shares(make())
    net.sgen["in_service"] = False  # pandapower would give these a voltage dependence too
    plain = runpp(net, voltage_depend_loads=False)
    ours = solve_both(net)
    assert (ours.res_bus.vm_pu - plain.res_bus.vm_pu).abs().max() > 1e-5
    assert not [note for note in ours.case.notes if "voltage-dependent" in note]


@pytest.mark.parametrize("make", [nw.example_multivoltage, nw.create_cigre_network_mv, nw.mv_oberrhein, nw.case_illinois200])
def test_loads_of_constant_impedance_equal_shunts(make):
    """Also where loads share a bus with others and with static generators."""
    net = make()
    net.load["const_z_p_percent"] = net.load["const_z_q_percent"] = 100.0
    ours = runpp(net, tolerance_mva=1e-9, max_iteration=30)
    for load in net.load[net.load.in_service].itertuples():
        pp.create_shunt(net, load.bus, p_mw=load.p_mw * load.scaling, q_mvar=load.q_mvar * load.scaling)
    net.load["in_service"] = False
    pp.runpp(net, numba=False, tolerance_mva=1e-9, max_iteration=30)
    assert_same(ours, net)


def test_reactive_power_adds_up():
    """What a generator supplies is what the loads and lines at its bus take."""
    net = with_shares(nw.case118())
    ours = runpp(net, tolerance_mva=1e-9)
    single = net.gen.index[~net.gen.bus.duplicated(keep=False) & ~net.gen.bus.isin(net.ext_grid.bus)]
    checked = 0
    for i in single:
        bus = net.gen.bus[i]
        vm = ours.res_bus.vm_pu[bus]
        taken = sum(
            getattr(ours, f"res_{table}")[f"q_{side}_mvar"][net[table][f"{side}_bus"] == bus].sum()
            for table, sides in (("line", ("from", "to")), ("trafo", ("hv", "lv")))
            for side in sides
        )
        taken += vm**2 * net.shunt.q_mvar[net.shunt.bus == bus].sum()
        for load in net.load[net.load.bus == bus].itertuples():
            z, i_ = load.const_z_q_percent / 100, load.const_i_q_percent / 100
            taken += load.q_mvar * (1 - z - i_ + i_ * vm + z * vm**2)
            checked += 1
        assert ours.res_gen.q_mvar[i] == pytest.approx(taken, abs=1e-6)
    assert checked > 30


def test_loads_at_one_bus_keep_their_own_voltage_dependence():
    # pandapower takes the mean of both loads, so its line does not carry what its loads draw.
    net = two_buses(const_z_p_percent=100, const_z_q_percent=100)
    pp.create_load(net, 1, 3, 0)
    ours = runpp(net)
    assert [note for note in ours.case.notes if "voltage-dependent" in note]
    net.load.loc[0, "in_service"] = False
    pp.create_shunt(net, 1, q_mvar=2, p_mw=8)
    pp.runpp(net, numba=False)
    assert_same(ours, net)


def test_outages_with_voltage_dependent_loads_as_in_pandapower():
    ours, theirs = with_shares(nw.case118()), with_shares(nw.case118())
    cases = {"line": {"index": ours.line.index[::9]}}
    found = run_contingency(ours, cases, tolerance_mva=1e-9)
    expected = contingency_pandapower(theirs, cases, numba=False, tolerance_mva=1e-9)
    np.testing.assert_allclose(found["bus"]["min_vm_pu"], expected["bus"]["min_vm_pu"], rtol=0, atol=1e-7)
    for name in ("max_loading_percent", "loading_percent"):
        np.testing.assert_allclose(found["line"][name], expected["line"][name], rtol=0, atol=1e-3)
        np.testing.assert_allclose(ours.res_line[name], theirs.res_line[name], rtol=0, atol=1e-3)


def test_what_a_dark_part_loses_is_what_its_loads_drew():
    case = from_pandapower(two_buses(const_z_p_percent=100, const_z_q_percent=100))
    [row] = case.screen().to_dict("records")
    assert row["lost_load_mw"] == pytest.approx(8 * case.solve().res_bus.vm_pu[1] ** 2)
    assert not row["secure"]


def test_profiles_of_voltage_dependent_loads():
    net = with_shares(nw.create_cigre_network_hv())
    rng = np.random.default_rng(3)
    table = pd.DataFrame(net.load.p_mw.to_numpy() * rng.uniform(0.3, 1.3, (4, len(net.load))), columns=net.load.index)
    ours = run_timeseries(net, {("load", "p_mw"): table}, tolerance_mva=1e-9)
    for step in table.index:
        net.load["p_mw"] = table.loc[step]
        pp.runpp(net, numba=False, tolerance_mva=1e-9, max_iteration=60)
        np.testing.assert_allclose(ours["res_bus.vm_pu"].loc[step], net.res_bus.vm_pu, rtol=0, atol=1e-8)


def with_curves(net, element):
    from pandapower.control.util.auxiliary import create_q_capability_characteristics_object

    p = net[element].p_mw.abs().max() * 1.2
    net["q_capability_curve_table"] = pd.DataFrame(
        {"id_q_capability_curve": [0, 0], "p_mw": [0.0, p], "q_min_mvar": [-5.0, -3.0], "q_max_mvar": [5.0, 1.0]}
    )
    net[element]["id_q_capability_characteristic"] = 0
    net[element]["reactive_capability_curve"] = [True] + [False] * (len(net[element]) - 1)
    net[element]["curve_style"] = "straightLineYValues"
    net[element]["min_q_mvar"], net[element]["max_q_mvar"] = -300.0, 300.0
    create_q_capability_characteristics_object(net)
    return net


def test_reactive_limits_from_a_capability_curve():
    net = with_curves(nw.case9(), "gen")
    ours = solve_both(net, enforce_q_lims=True)
    assert ours.res_gen.q_mvar[0] == pytest.approx(5 - 4 / 1.2, abs=1e-6)
    assert ours.case.network.to_dict()["generators"][1]["q_max_mvar"] == pytest.approx(5 - 4 / 1.2)


@pytest.mark.parametrize("curve", [False, True])
def test_static_generators_beyond_their_reactive_limits(curve):
    net = two_buses()
    pp.create_sgen(net, 1, p_mw=4, q_mvar=6, scaling=0.5, min_q_mvar=-2, max_q_mvar=2)
    if curve:
        with_curves(net, "sgen")
    ours = solve_both(net, enforce_q_lims=True)
    free = solve_both(net)
    assert free.res_bus.vm_pu[1] > ours.res_bus.vm_pu[1] + 1e-3
    assert "static generators held at a reactive limit: 1" in ours.case.notes
    # The network depends on the option, so it cannot be chosen afterwards.
    for case, wrong in ((free.case, True), (ours.case, False)):
        with pytest.raises(ValueError, match=f"from_pandapower\\(net, enforce_q_lims={wrong}\\)"):
            case.solve(enforce_q_lims=wrong)
    if not curve:
        profile = pd.DataFrame({0: [0.0, 1.0, 6.0]})
        table = run_timeseries(net, {("sgen", "q_mvar"): profile}, enforce_q_lims=True, tolerance_mva=1e-9)
        for step, q in profile[0].items():
            net.sgen["q_mvar"] = q
            pp.runpp(net, numba=False, enforce_q_lims=True, tolerance_mva=1e-9)
            np.testing.assert_allclose(table["res_bus.vm_pu"].loc[step], net.res_bus.vm_pu, rtol=0, atol=1e-8)


def test_options_that_change_the_network():
    net = nw.example_multivoltage()
    net.line["alpha"] = 4.03e-3
    net.line["temperature_degree_celsius"] = 80.0
    net.trafo3w["pfe_kw"], net.trafo3w["i0_percent"] = 60.0, 0.5
    net.trafo["shift_degree"] = 30.0
    net.gen["max_p_mw"] = net.gen.p_mw * 0.7
    net.sgen["max_p_mw"] = net.sgen.p_mw * 0.5
    base = runpp(net).res_bus.vm_pu
    changed = 0
    for options in (
        {"trafo3w_losses": "star"},
        {"trafo3w_losses": "lv"},
        {"consider_line_temperature": True},
        {"neglect_open_switch_branches": True},
        {"enforce_p_lims": True},
        {"calculate_voltage_angles": False},
        {"trafo_model": "pi"},
    ):
        ours = solve_both(net, **options)
        changed += (ours.res_bus.vm_pu - base).abs().max() > 1e-7
        # Stored in the net they do the same.
        pp.set_user_pf_options(net, overwrite=True, **options)
        assert_same(runpp(net, tolerance_mva=1e-9), net)
        with pytest.raises(ValueError, match="pass it to from_pandapower"):
            name, value = next(iter(options.items()))
            other = {"star": "hv", "lv": "hv", "pi": "t"}.get(value, not value)
            ours.case.solve(**{name: other})
        net.user_pf_options = {}
    assert changed >= 5


def test_the_ratio_of_switches_with_an_impedance():
    net = two_buses()
    c = pp.create_bus(net, 20)
    pp.create_switch(net, 1, c, "b", z_ohm=2.0)
    pp.create_load(net, c, 1, 0.5)
    assert solve_both(net, switch_rx_ratio=0.2).res_bus.vm_pu[2] != solve_both(net).res_bus.vm_pu[2]


@pytest.mark.parametrize(
    ("name", "value"),
    [("tdpf", True), ("run_control", True), ("trafo_loading", "power")],
)
def test_options_without_a_counterpart_are_refused_everywhere(name, value):
    net = nw.case9()
    pp.set_user_pf_options(net, **{name: value})
    cases = {"line": {"index": [0]}}
    table = pd.DataFrame({0: [50.0]})
    profiles = {("load", "p_mw"): table}
    for run in (
        *([lambda **k: runpp(net, **k)] if name != "run_control" else []),
        lambda **k: from_pandapower(net, **k),
        lambda **k: run_contingency(net, cases, **k),
        lambda **k: run_timeseries(net, profiles, **k),
        lambda **k: screen_timeseries(net, profiles, **k),
        lambda **k: capacity_timeseries(net, profiles, buses=[4], **k),
    ):
        with pytest.raises(ValueError, match=f"{name}=.*set_user_pf_options, is not supported. With {name}="):
            run()
        run(**{name: {"trafo_loading": "current"}.get(name, False)})
        assert net.user_pf_options == {name: value}
    net.user_pf_options = {}
    with pytest.raises(ValueError, match=f"{name}={value!r} is not supported"):
        from_pandapower(net, **{name: value})


def test_options_without_an_effect_are_accepted_and_others_are_not():
    net = nw.case9()
    plain = runpp(net).res_bus.vm_pu
    same = runpp(net, numba=False, init="dc", algorithm="iwamoto_nr", check_connectivity=True, lightsim2grid=False)
    assert (same.res_bus.vm_pu == plain).all()
    with pytest.raises(openflux.NotConvergedError):
        runpp(net, max_iteration=1)
    loose = runpp(net, tolerance_mva=1.0)
    assert loose.result.document["convergence"]["tolerance_pu"] == 1.0 / net.sn_mva
    with pytest.raises(TypeError, match="tolerance_mw"):
        runpp(net, tolerance_mw=1)
    with pytest.raises(TypeError, match="not an option"):
        from_pandapower(net, tolerance_mw=1)
    with pytest.raises(TypeError, match="not an option"):
        run_contingency(net, {}, tolerance_mw=1)


def test_loading_limits_of_the_net_count_in_every_study():
    def ring(limit):
        net = nw.create_cigre_network_mv()
        net.switch["closed"] = True
        net.line["max_loading_percent"], net.trafo["max_loading_percent"] = limit, 110.0
        return net

    usual, strict = ring(100.0), ring(60.0)
    rows = {}
    for net, limit in ((usual, 100.0), (strict, 60.0)):
        case = from_pandapower(net)
        table = case.screen({"line": {"index": net.line.index}})
        found = run_contingency(net, {"line": {"index": net.line.index}}, write_to_net=False)["line"]
        # With the losses of a transformer at its bus the loadings are the same.
        assert ((table.new_overloads > 0) == found["causes_overloading"]).all()
        rows[limit] = int((table.new_overloads > 0).sum())
        most = case.capacity(buses=[5]).max_mw[5]
        pp.create_sgen(net, 5, p_mw=most)
        pp.runpp(net, numba=False)
        parts = net.res_line.loading_percent.max() / limit, net.res_trafo.loading_percent.max() / 110
        assert max(parts) == pytest.approx(1, abs=2e-3)
        net.sgen = net.sgen.iloc[:0]
    assert rows[60.0] > rows[100.0] > 0
    # Per line, also in a time series.
    net = ring(100.0)
    net.line.loc[3, "max_loading_percent"] = 20.0
    table = pd.DataFrame([net.load.p_mw, net.load.p_mw], index=[0, 1])
    series = screen_timeseries(net, {("load", "p_mw"): table})
    summary = series.summary
    [name] = [label for label in summary.index if label.startswith("line 3 ")]
    assert summary.max_loading_percent[name] < 100 and summary.steps_overloaded[name] == 2
    assert from_pandapower(net).network.to_dict()["branches"][3]["max_loading_percent"] == 20.0


def test_fused_buses_have_the_tightest_voltage_limits():
    net = two_buses()
    net.bus["min_vm_pu"], net.bus["max_vm_pu"] = 0.9, 1.1
    b = pp.create_bus(net, 20, min_vm_pu=0.8, max_vm_pu=1.03)
    c = pp.create_bus(net, 20, min_vm_pu=0.97, max_vm_pu=1.2)
    pp.create_switch(net, 1, b, "b")
    pp.create_switch(net, b, c, "b", closed=False)
    of = {x["id"]: (x["vm_min_pu"], x["vm_max_pu"]) for x in from_pandapower(net).network.to_dict()["buses"]}
    assert (of[0], of[1], of[3]) == ((0.9, 1.1), (0.9, 1.03), (0.97, 1.2))
    net.switch["closed"] = True
    of = {x["id"]: (x["vm_min_pu"], x["vm_max_pu"]) for x in from_pandapower(net).network.to_dict()["buses"]}
    assert (of[0], of[1]) == ((0.9, 1.1), (0.97, 1.03))


@pytest.mark.parametrize("weights", [(1.0, 1.0), (1.0, 3.0), (0.0, 0.0)])
def test_external_grids_at_one_bus_share_as_in_pandapower(weights):
    net = two_buses()
    pp.create_ext_grid(net, 0)
    pp.create_gen(net, 0, p_mw=1.5, vm_pu=1.0)
    net.ext_grid["slack_weight"] = weights
    ours = runpp(net)
    # From any other start pandapower divides the power of the DC solution equally.
    pp.runpp(net, numba=False, init="flat")
    np.testing.assert_allclose(ours.res_ext_grid.p_mw, net.res_ext_grid.p_mw, atol=1e-6)
    np.testing.assert_allclose(ours.res_gen.p_mw, net.res_gen.p_mw, atol=1e-6)


def test_export_keeps_voltage_dependence_and_limits():
    net = with_shares(nw.case9())
    net.line["max_loading_percent"] = 80.0
    case = from_pandapower(net)
    back = to_pandapower(case.network)
    pp.runpp(back, numba=False, tolerance_mva=1e-9)
    np.testing.assert_allclose(back.res_bus.vm_pu, case.solve(tolerance_mva=1e-9).res_bus.vm_pu, atol=1e-8)
    assert (back.line.max_loading_percent == 80.0).all()
    pp.create_load(net, net.load.bus.iloc[0], 1.0)
    with pytest.warns(UserWarning, match="pandapower applies the mean"):
        to_pandapower(from_pandapower(net).network)


def test_outages_and_profiles_in_a_wrong_form_say_what_is_right():
    net = nw.case9()
    with pytest.raises(TypeError, match=r'such as \("load", "p_mw"\)'):
        run_timeseries(net, {"load.p_mw": pd.DataFrame({0: [1.0]})})
    with pytest.raises(TypeError, match="must be a pandas.DataFrame"):
        run_timeseries(net, {("load", "p_mw"): np.ones((2, 3))})
    network = from_pandapower(net).network
    with pytest.raises(ValueError, match=r'one column for each entry of network.to_dict\(\)\["loads"\]'):
        openflux.solve_scenarios(network, load_p_mw=np.ones((2, 7)))


def with_everything():
    net = nw.example_multivoltage()
    bus = net.load.bus.iloc[0]
    pp.create_storage(net, bus, 0.3, 1.0, q_mvar=0.1)
    pp.create_motor(net, bus, pn_mech_mw=0.2, cos_phi=0.9, efficiency_percent=95)
    pp.create_ward(net, bus, 0.1, 0.05, 0.02, 0.01)
    pp.create_asymmetric_load(net, bus, p_a_mw=0.1, p_b_mw=0.2, p_c_mw=0.05, q_a_mvar=0.01)
    pp.create_load(net, bus, 5.0, in_service=False)
    net.line.loc[net.line.index[-1], "in_service"] = False
    return net


def with_a_dc_line():
    net = nw.case9()
    pp.create_dcline(net, 3, 5, p_mw=20, loss_percent=1.0, loss_mw=0.5, vm_from_pu=1.0, vm_to_pu=1.0)
    return net


def with_island():
    net = nw.create_cigre_network_mv(with_der="pv_wind")
    net.line.loc[net.line.index[4:7], "in_service"] = False
    return net


@pytest.mark.parametrize("make", [with_everything, with_a_dc_line, with_island, nw.create_cigre_network_lv, nw.case118])
@pytest.mark.parametrize("limits", [False, True])
def test_write_to_fills_every_table_as_pandapower_does(make, limits):
    net = make()
    expected, untouched = copy.deepcopy(net), copy.deepcopy(net)
    options = {"tolerance_mva": 1e-9, "max_iteration": 30, "enforce_q_lims": limits}
    pp.runpp(expected, numba=False, **options)
    result = runpp(net, **options)
    assert pp.toolbox.nets_equal(net, untouched)
    result.write_to(net)
    tables = [name for name in expected if name.startswith("res_") and "_empty_" + name in expected]
    assert len(tables) > 20 and net.converged
    for name in tables:
        pd.testing.assert_frame_equal(net[name], expected[name], check_exact=False, rtol=1e-6, atol=1e-5, obj=name)
    # The same result for a copy, and never for another net.
    result.write_to(untouched)
    pd.testing.assert_frame_equal(untouched.res_bus, net.res_bus)
    with pytest.raises(ValueError, match="other elements than the net of this result"):
        result.write_to(nw.case4gs())


def test_write_to_has_the_power_of_loads_at_their_voltage():
    net = two_buses(const_z_p_percent=100, const_z_q_percent=100)
    ours = runpp(net)
    ours.write_to(net)
    vm = ours.res_bus.vm_pu.iloc[1]
    np.testing.assert_allclose(net.res_load.p_mw, 8 * vm**2, rtol=1e-12)
    np.testing.assert_allclose(net.res_bus.p_mw.iloc[1], 8 * vm**2, rtol=1e-12)
    np.testing.assert_allclose(net.res_bus.p_mw.sum(), -net.res_line.pl_mw.sum(), rtol=1e-9)


@pytest.mark.parametrize("enforce", [False, True])
@pytest.mark.parametrize("load", [0.5, 1, 2.5])
@pytest.mark.parametrize("reference", ["ext_grid", "slack generator"])
@pytest.mark.parametrize("limits", [[(-10, 10)], [(-1, 2), (-40, 60)], [None], [None, (-5, 5)], [(3, 3), (-5, 5)]])
def test_generators_at_one_bus_divide_the_reactive_power_as_in_pandapower(limits, reference, load, enforce):
    net = nw.case9()
    net.load.q_mvar *= load
    slack = net.ext_grid.bus.iloc[0]
    if reference == "slack generator":
        net.ext_grid = net.ext_grid.iloc[:0]
        pp.create_gen(net, slack, p_mw=30, vm_pu=1.0, slack=True, min_q_mvar=-20, max_q_mvar=30)
    for bus in (slack, 2):
        for pair in limits:
            own = {} if pair is None else {"min_q_mvar": pair[0], "max_q_mvar": pair[1]}
            pp.create_gen(net, bus, p_mw=10, vm_pu=1.0, **own)
    ours = solve_both(net, enforce_q_lims=enforce)
    steps = run_timeseries(
        net,
        {("load", "p_mw"): pd.DataFrame([net.load.p_mw] * 2, index=[0, 1])},
        log_variables=[("res_gen", "q_mvar"), ("res_gen", "p_mw")],
        enforce_q_lims=enforce,
    )
    np.testing.assert_allclose(steps["res_gen.q_mvar"].iloc[1], ours.res_gen.q_mvar, atol=1e-4)
    np.testing.assert_allclose(steps["res_gen.p_mw"].iloc[1], ours.res_gen.p_mw, atol=1e-4)


def test_loads_with_unequal_phases_are_noted():
    notes = from_pandapower(with_everything()).notes
    assert "asymmetric loads and generators count with the sum of their phases, as in runpp: 1" in notes
    assert not any("asymmetric" in note for note in from_pandapower(nw.case9()).notes)


def weighted(make, by="p_mw"):
    net = make()
    net.gen["slack_weight"] = net.gen[by].clip(lower=0) / 100
    return net


def with_a_generator_at_the_external_grid():
    net = nw.case9()
    pp.create_gen(net, net.ext_grid.bus[0], 20.0, slack_weight=3.0)
    net.gen["slack_weight"] = [1.0, 2.0, 3.0]
    return net


def with_two_external_grids_at_a_bus():
    net = weighted(nw.case9)
    pp.create_ext_grid(net, net.ext_grid.bus[0], slack_weight=2.0)
    return net


@pytest.mark.parametrize(
    "make",
    [
        lambda: weighted(nw.case39),
        lambda: weighted(nw.case118),
        lambda: weighted(nw.case300),
        lambda: weighted(nw.example_multivoltage),
        with_a_generator_at_the_external_grid,
        with_two_external_grids_at_a_bus,
    ],
)
@pytest.mark.parametrize("own_share", [1.0, 0.0])
def test_a_distributed_slack_as_in_pandapower(make, own_share):
    net = make()
    net.ext_grid["slack_weight"] *= own_share
    result = runpp(net, distributed_slack=True)
    pp.runpp(net, distributed_slack=True, tolerance_mva=1e-9, max_iteration=30)
    np.testing.assert_allclose(result.res_bus.vm_pu, net.res_bus.vm_pu, atol=1e-7)
    np.testing.assert_allclose(result.res_bus.va_degree, net.res_bus.va_degree, atol=1e-5)
    np.testing.assert_allclose(result.res_gen.p_mw, net.res_gen.p_mw, atol=1e-4)
    np.testing.assert_allclose(result.res_gen.q_mvar, net.res_gen.q_mvar, atol=1e-4)
    np.testing.assert_allclose(result.res_ext_grid.p_mw, net.res_ext_grid.p_mw, atol=1e-4)
    np.testing.assert_allclose(result.res_line.loading_percent, net.res_line.loading_percent, atol=1e-4)


def test_a_distributed_slack_in_time_steps_and_where_it_is_refused():
    net = weighted(nw.case118)
    pp.set_user_pf_options(net, distributed_slack=True)
    # The last step has far more load than the network can carry.
    table = pd.DataFrame([net.load.p_mw * f for f in (0.8, 1.1, 9.0)], index=["low", "high", "none"])
    profiles = {("load", "p_mw"): table}
    with pytest.warns(UserWarning, match="1 of 3 time steps have no solution"):
        result = run_timeseries(net, profiles, log_variables=[("res_bus", "vm_pu"), ("res_gen", "p_mw")])
    assert list(result.converged) == [True, True, False]
    assert result["res_bus.vm_pu"].loc["none"].isna().all()
    assert result.reproducibility["options"]["distributed_slack"] is True
    for step in ("low", "high"):
        one = copy.deepcopy(net)
        one.load["p_mw"] = table.loc[step]
        pp.runpp(one, tolerance_mva=1e-9)
        np.testing.assert_allclose(result["res_gen.p_mw"].loc[step], one.res_gen.p_mw, atol=1e-4)
        np.testing.assert_allclose(result["res_bus.vm_pu"].loc[step], one.res_bus.vm_pu, atol=1e-7)

    case = from_pandapower(net)
    np.testing.assert_allclose(case.solve(distributed_slack=False).res_gen.p_mw, net.gen.p_mw, atol=1e-9)
    for study in (
        lambda **k: case.screen([("line", 0)], **k),
        lambda **k: case.capacity(buses=[4], **k),
        lambda **k: screen_timeseries(net, {("load", "p_mw"): table[:2]}, outages=[("line", 0)], **k),
    ):
        with pytest.raises(ValueError, match="distributed_slack=True is for runpp"):
            study()
        study(distributed_slack=False)

    with pytest.raises(ValueError, match="sum above 0"):
        zero = nw.case9()
        zero.ext_grid["slack_weight"] = 0.0
        runpp(zero, distributed_slack=True)
    with pytest.raises(ValueError, match="needs one bus with an external grid or slack generator, and there are 2"):
        two = nw.case9()
        pp.create_ext_grid(two, 4)
        runpp(two, distributed_slack=True)


@pytest.mark.parametrize("make", [with_everything, with_island, nw.case118, nw.example_multivoltage])
def test_all_results_after_every_outage_as_in_pandapower(make):
    net = make()
    keep = [("res_bus", "vm_pu"), ("res_bus", "va_degree"), ("res_line", "loading_percent"), ("res_line", "p_from_mw")]
    keep += [("res_trafo", "loading_percent"), ("res_trafo", "pl_mw"), ("res_trafo3w", "loading_percent")]
    chosen = [("line", int(i)) for i in net.line.index[net.line.in_service][::5]]
    chosen += [("trafo", int(i)) for i in net.trafo.index[:3]] + [("trafo3w", int(i)) for i in net.trafo3w.index]
    result = run_outages(net, chosen, log_variables=keep)
    assert [elements[0] for elements in result.outages] == chosen
    assert (result.status == "converged").all()
    for table, index in chosen:
        one = copy.deepcopy(net)
        one[table].loc[index, "in_service"] = False
        pp.runpp(one, tolerance_mva=1e-8)
        for name, column in keep:
            got, expected = result[f"{name}.{column}"].loc[table, index], one[name][column]
            # What is out of service, or has no supply, carries nothing.
            np.testing.assert_array_equal(got.index, expected.index)
            got, expected = (x.fillna(0.0).to_numpy(float) for x in (got, expected))
            # The iron losses of a transformer that is out stay at its bus.
            np.testing.assert_allclose(got, expected, atol=1e-6 if table == "line" else 2e-2, err_msg=f"{table} {index} {name}.{column}")


def test_outages_of_several_elements_and_what_is_refused():
    net = nw.case9()
    result = run_outages(net, [("line", 0), [("line", 2), ("line", 3)]])
    assert result.outages == [(("line", 0),), (("line", 2), ("line", 3))]
    assert list(result.status.index) == ["line 0", "line 2 + line 3"]
    assert result["res_line.loading_percent"].shape == (2, len(net.line))
    whole = run_outages(net)
    assert whole["res_bus.vm_pu"].index.names == ["element", "index"] and len(whole.status) == len(net.line)
    with pytest.raises(ValueError, match="without generators"):
        run_outages(net, [("gen", 0)])
    with pytest.raises(ValueError, match="res_gen.p_mw is not a result of run_outages; there is res_bus, res_line"):
        run_outages(net, log_variables=[("res_gen", "p_mw")])
    with pytest.raises(KeyError, match="add it to log_variables"):
        whole["res_line.i_ka"]


def set_points(net, steps=5):
    """Voltage set points of the generators and external grids that move apart over the time steps."""
    rng = np.random.default_rng(5)
    return {
        (e, "vm_pu"): pd.DataFrame(net[e].vm_pu.to_numpy() + rng.uniform(-0.02, 0.02, (steps, len(net[e]))), columns=net[e].index)
        for e in ("gen", "ext_grid")
        if len(net[e])
    }


@pytest.mark.parametrize("make", [nw.case39, nw.case118, nw.example_multivoltage])
@pytest.mark.parametrize("limits", [False, True])
def test_voltage_set_points_that_change_as_in_pandapower(make, limits):
    net = make()
    profiles = set_points(net) | {("load", "p_mw"): pd.DataFrame([net.load.p_mw * f for f in (0.8, 0.9, 1, 1.05, 1.1)], index=range(5))}
    log = [("res_bus", "vm_pu"), ("res_gen", "q_mvar"), ("res_ext_grid", "p_mw")]
    result = run_timeseries(net, profiles, log_variables=log, enforce_q_lims=limits)
    assert result.converged.all()
    for step in range(5):
        one = copy.deepcopy(net)
        for (element, column), table in profiles.items():
            one[element][column] = table.loc[step]
        pp.runpp(one, tolerance_mva=1e-9, enforce_q_lims=limits)
        np.testing.assert_allclose(result["res_bus.vm_pu"].loc[step], one.res_bus.vm_pu, atol=1e-6)
        np.testing.assert_allclose(result["res_gen.q_mvar"].loc[step], one.res_gen.q_mvar, atol=1e-2)
        np.testing.assert_allclose(result["res_ext_grid.p_mw"].loc[step], one.res_ext_grid.p_mw, atol=1e-3)


def test_voltage_set_points_from_a_controller_and_in_the_other_studies():
    from pandapower.control import ConstControl
    from pandapower.timeseries import DFData

    net = nw.case39()
    table = pd.DataFrame({"grid": [0.98, 1.0, 1.03]})
    ConstControl(net, "ext_grid", "vm_pu", element_index=net.ext_grid.index, profile_name=["grid"], data_source=DFData(table))
    result = run_timeseries(net)
    np.testing.assert_allclose(result["res_bus.vm_pu"][net.ext_grid.bus[0]], table.grid, atol=1e-9)

    # In every other study a step is the net with the set points of that step.
    net = nw.case39()
    profiles = {("gen", "vm_pu"): set_points(net)["gen", "vm_pu"][:2]}
    outages = [("line", 3), ("gen", 2)]
    screened = screen_timeseries(net, profiles, outages=outages)
    room = capacity_timeseries(net, profiles, buses=[4])
    for step in range(2):
        one = copy.deepcopy(net)
        one.gen["vm_pu"] = profiles["gen", "vm_pu"].loc[step]
        case = from_pandapower(one)
        alone = case.screen(outages).set_index("outage")
        np.testing.assert_allclose(screened.loading_percent.loc[step, alone.index], alone.max_loading_percent, atol=1e-5)
        np.testing.assert_allclose(room.max_mw.loc[step, 4], case.capacity(buses=[4]).max_mw.iloc[0], atol=1e-2)


def test_voltage_set_points_that_cannot_be():
    net = nw.case9()
    pp.create_gen(net, net.gen.bus[0], 10.0, vm_pu=net.gen.vm_pu[0])
    together = pd.DataFrame({0: [1.0, 1.02], 2: [1.0, 1.02]})
    assert run_timeseries(net, {("gen", "vm_pu"): together}).converged.all()
    crossed = pd.DataFrame({0: [1.0, 1.0, 1.02], 2: [1.0, 1.02, 1.0]})
    with pytest.raises(ValueError, match="gen 0 and gen 2 hold the voltage of the same bus, with different set points at time step 1"):
        run_timeseries(net, {("gen", "vm_pu"): crossed})
    with pytest.raises(ValueError, match="with the mean of the profiles: .* different setpoints"):
        run_timeseries(net, {("gen", "vm_pu"): together[[0]]})
    with pytest.raises(ValueError, match="profile gen.vm_pu is 0.0 at time step 1, gen 0; it must be above 0"):
        run_timeseries(net, {("gen", "vm_pu"): pd.DataFrame({0: [1.0, 0.0]})})
