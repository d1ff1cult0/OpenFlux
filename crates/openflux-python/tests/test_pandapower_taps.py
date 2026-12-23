"""Tap changers in time steps, next to pandapower's own run_timeseries."""

import copy

import numpy as np
import pytest

pp = pytest.importorskip("pandapower")
import pandapower.networks as nw  # noqa: E402
import pandas as pd  # noqa: E402
from pandapower.auxiliary import ControllerNotConverged  # noqa: E402
from pandapower.control import ConstControl, ContinuousTapControl, DiscreteTapControl, run_control  # noqa: E402
from pandapower.timeseries import DFData, OutputWriter  # noqa: E402
from pandapower.timeseries import run_timeseries as pandapower_timeseries  # noqa: E402

from openflux import _taps  # noqa: E402
from openflux import NotConvergedError  # noqa: E402
from openflux.pandapower import (  # noqa: E402
    capacity_timeseries,
    from_pandapower,
    run_timeseries,
    runpp,
    screen_timeseries,
)

STEPS = 24
LOG = [
    ("res_bus", "vm_pu"), ("res_line", "loading_percent"), ("res_trafo", "loading_percent"), ("res_trafo", "p_hv_mw"),
    ("res_trafo", "pl_mw"), ("res_trafo", "ql_mvar"), ("trafo", "tap_pos"),
]  # fmt: skip


def loads(net, low=0.1, high=1.6, steps=STEPS):
    """A load that rises and falls twice, with some noise."""
    noise = np.random.default_rng(1).normal(0, 0.03, steps)
    factor = low + (high - low) * (0.5 - 0.5 * np.cos(np.linspace(0, 4 * np.pi, steps))) + noise
    return {
        ("load", c): pd.DataFrame(np.outer(factor, net.load[c]), columns=net.load.index) for c in ("p_mw", "q_mvar")
    }


def each_its_own(side="hv"):
    net = nw.mv_oberrhein()
    net.trafo["tap_side"] = side
    for i in net.trafo.index:
        DiscreteTapControl(net, i, 0.99, 1.01)
    return net


def one_for_both():
    net = nw.mv_oberrhein()
    DiscreteTapControl(net, net.trafo.index.to_numpy(), 0.98, 1.0)
    return net


def by_set_point():
    net = nw.mv_oberrhein()
    for i in net.trafo.index:
        DiscreteTapControl.from_tap_step_percent(net, i, 1.0, tol=2e-3)
    return net


def two_levels():
    net = nw.example_multivoltage()
    DiscreteTapControl(net, 1, 0.985, 1.02, level=0)
    DiscreteTapControl(net, 0, 1.0, 1.03, side="mv", element="trafo3w", level=1)
    return net


@pytest.mark.parametrize("make", [each_its_own, lambda: each_its_own("lv"), one_for_both, by_set_point, two_levels])
def test_tap_changers_as_in_pandapower(make):
    net = make()
    log = LOG + [("trafo3w", "tap_pos"), ("res_trafo3w", "loading_percent")] * bool(len(net.trafo3w))
    before = net.trafo.tap_pos.copy(), net.trafo3w.tap_pos.copy()
    profiles = loads(net)
    result = run_timeseries(net, profiles, log_variables=log, tolerance_mva=1e-7)
    pd.testing.assert_series_equal(net.trafo.tap_pos, before[0])
    assert result.converged.all()
    assert len(result.reproducibility["tap_changers"]) == len(net.trafo3w) + (2 if not len(net.trafo3w) else 1)

    for (element, column), table in profiles.items():
        index = net[element].index
        ConstControl(net, element, column, element_index=index, profile_name=index, data_source=DFData(table), order=-1)
    writer = OutputWriter(net, time_steps=range(STEPS), log_variables=log, output_path=None)
    pandapower_timeseries(net, time_steps=range(STEPS), verbose=False, tolerance_mva=1e-7)
    moves = 0
    for element, column in log:
        name = f"{element}.{column}"
        expected = writer.output[name].to_numpy(float)
        if column == "tap_pos":
            np.testing.assert_array_equal(result[name], expected)
            moves += np.nansum(np.abs(np.diff(expected, axis=0)))
        else:
            np.testing.assert_allclose(result[name], expected, atol=1e-3 if "loading" in column else 1e-6, err_msg=name)
    assert moves > 3
    net.trafo["tap_pos"], net.trafo3w["tap_pos"] = before
    # With the ConstControl controllers next to the tap changers, and without profiles.
    again = run_timeseries(net, log_variables=log, tolerance_mva=1e-7)
    pd.testing.assert_frame_equal(again["trafo.tap_pos"], result["trafo.tap_pos"], check_names=False)


@pytest.mark.parametrize("make", [each_its_own, lambda: each_its_own("lv"), one_for_both, two_levels])
def test_a_single_power_flow_with_tap_changers(make):
    net = make()
    ConstControl(net, "load", "p_mw", net.load.index, profile_name="a", data_source=DFData(pd.DataFrame({"a": [9.0]})))
    net.load["scaling"] = 1.2
    theirs = copy.deepcopy(net)
    pp.runpp(theirs, run_control=True, tolerance_mva=1e-8)
    before = net.trafo.tap_pos.copy()
    result = runpp(net, run_control=True)
    pd.testing.assert_series_equal(net.trafo.tap_pos, before)
    assert (theirs.trafo.tap_pos != before).any()
    result.write_to(net)
    for element in ("trafo", "trafo3w"):
        np.testing.assert_array_equal(net[element].tap_pos, theirs[element].tap_pos)
    for (element, i), position in result.tap_pos.items():
        assert theirs[element].tap_pos[i] == position
    np.testing.assert_allclose(net.res_bus.vm_pu, theirs.res_bus.vm_pu, atol=1e-7)
    np.testing.assert_allclose(net.res_trafo.loading_percent, theirs.res_trafo.loading_percent, atol=1e-4)

    # Stored in the net it counts too, and False wins over that.
    pp.set_user_pf_options(net, run_control=True)
    net.trafo["tap_pos"] = before
    assert runpp(net).tap_pos is not None
    assert runpp(net, run_control=False).tap_pos is None


def test_a_single_tap_changer_that_does_not_come_to_rest():
    net = nw.mv_oberrhein()
    net.trafo["tap_step_percent"] = 4.0
    DiscreteTapControl(net, net.trafo.index.to_numpy(), 0.999, 1.001)
    with pytest.raises(ControllerNotConverged):
        run_control(copy.deepcopy(net))
    with pytest.raises(NotConvergedError, match="the tap changer does not come to rest: trafo 114, trafo 142"):
        runpp(net, run_control=True)


def test_a_band_that_is_too_narrow():
    net = nw.mv_oberrhein()
    for i in net.trafo.index:
        DiscreteTapControl(net, i, 0.9965, 1.0035)
    profiles = loads(net)
    with pytest.warns(UserWarning, match="time steps have no solution"):
        result = run_timeseries(net, profiles, log_variables=[("trafo", "tap_pos"), ("res_bus", "vm_pu")])
    for step in range(STEPS):
        for (element, column), table in profiles.items():
            net[element][column] = table.loc[step]
        try:
            run_control(net, tolerance_mva=1e-7)
            rest = True
        except ControllerNotConverged:
            rest = False
        assert result.converged[step] == rest
        assert result["res_bus.vm_pu"].loc[step].isna().all() != rest
        np.testing.assert_array_equal(result["trafo.tap_pos"].loc[step], net.trafo.tap_pos)
    assert 0 < result.converged.sum() < STEPS


def test_tap_positions_with_a_profile():
    net = nw.mv_oberrhein()
    rng = np.random.default_rng(2)
    taps = pd.DataFrame(rng.integers(-9, 10, (6, 2)), columns=net.trafo.index)
    profiles = loads(net, steps=6) | {("trafo", "tap_pos"): taps}
    result = run_timeseries(net, profiles, log_variables=LOG)
    np.testing.assert_array_equal(result["trafo.tap_pos"], taps)
    for step in range(6):
        one = copy.deepcopy(net)
        for (element, column), table in profiles.items():
            one[element][column] = table.loc[step]
        pp.runpp(one, tolerance_mva=1e-8)
        np.testing.assert_allclose(result["res_bus.vm_pu"].loc[step], one.res_bus.vm_pu, atol=1e-7)
        np.testing.assert_allclose(result["res_trafo.pl_mw"].loc[step], one.res_trafo.pl_mw, atol=1e-6)

    # One transformer with a profile, the other with a controller.
    first, second = net.trafo.index
    DiscreteTapControl(net, second, 0.99, 1.01)
    result = run_timeseries(net, profiles | {("trafo", "tap_pos"): taps[[first]]}, log_variables=LOG)
    np.testing.assert_array_equal(result["trafo.tap_pos"][first], taps[first])
    low = result["res_bus.vm_pu"][net.trafo.lv_bus[second]]
    assert low.between(0.99, 1.01).all()
    with pytest.raises(ValueError, match=f"trafo {second} has both a profile and a DiscreteTapControl"):
        run_timeseries(net, profiles)


def test_a_tap_changer_without_effect_is_reported():
    net = each_its_own()
    net.trafo["tap_changer_type"] = None
    with pytest.warns(UserWarning, match="no difference for trafo 114, trafo 142: .* tap_changer_type is empty"):
        run_timeseries(net, loads(net))


def test_the_prediction_only_saves_time():
    """The path is that of the sequence, however wrong the assumed effect of a tap is."""
    unit = _taps.Changer(("trafo", 0), 0, 0.99, 1.01, -1, -9, 9, 0)
    load = 0.05 * np.sin(np.arange(200) / 7) + np.random.default_rng(4).normal(0, 0.005, 200)

    def voltage(step, position):
        return 1.0 - load[step] - 0.015 * position + 0.0003 * position**2

    position, path = 3.0, []
    for step in range(200):
        while way := unit.move(voltage(step, position), position):
            position += way
        path.append(position)
    for effect in (-0.015, 0.0, 0.02):
        solved = []

        def voltages(steps, positions):
            solved.append(len(steps))
            return voltage(steps, positions[:, 0])[:, None], np.ones(len(steps), dtype=bool)

        ends, rest = _taps.follow([unit], [3.0], 200, voltages, np.array([[effect]]))
        np.testing.assert_array_equal(ends[:, 0], path)
        assert rest.all()
        if effect == -0.015:
            assert len(solved) < 8 and sum(solved) < 500


def test_outages_and_capacity_with_the_taps_of_every_step():
    net = each_its_own()
    profiles = loads(net, steps=6)
    lines = [("line", int(i)) for i in net.line.index[[3, 40, 90]]]
    bus = int(net.load.bus.iloc[20])
    screened = screen_timeseries(net, profiles, outages=lines)
    room = capacity_timeseries(net, profiles, buses=[bus], max_mw=20.0)
    positions = run_timeseries(net, profiles, log_variables=[("trafo", "tap_pos")])["trafo.tap_pos"]
    assert positions.nunique().max() > 2
    for step in range(6):
        one = nw.mv_oberrhein()
        one.trafo["tap_pos"] = positions.loc[step]
        for (element, column), table in profiles.items():
            one[element][column] = table.loc[step]
        case = from_pandapower(one)
        alone = case.screen(lines).set_index("outage")
        np.testing.assert_allclose(screened.loading_percent.loc[step, alone.index], alone.max_loading_percent, atol=1e-5)
        assert (screened.secure.loc[step, alone.index] == alone.secure).all()
        np.testing.assert_allclose(room.max_mw.loc[step, bus], case.capacity(buses=[bus], max_mw=20.0).max_mw.iloc[0], atol=1e-2)
    fixed = nw.mv_oberrhein()
    taps = {("trafo", "tap_pos"): positions.set_axis(net.trafo.index, axis=1)}
    same = screen_timeseries(fixed, profiles | taps, outages=lines)
    pd.testing.assert_frame_equal(same.loading_percent, screened.loading_percent)


def test_what_is_refused():
    net = each_its_own()
    profiles = loads(net, steps=2)
    net.ext_grid["slack_weight"] = 1.0
    with pytest.raises(ValueError, match="distributed_slack=True together with tap positions"):
        run_timeseries(net, profiles, distributed_slack=True)
    plain = nw.mv_oberrhein()
    DiscreteTapControl(net, net.trafo.index[0], 0.98, 1.02)
    with pytest.raises(ValueError, match="has two DiscreteTapControl controllers"):
        run_timeseries(net, profiles)
    ContinuousTapControl(plain, plain.trafo.index[0], 1.0)
    with pytest.raises(ValueError, match=r"controller 0 \(ContinuousTapControl\) cannot be run"):
        run_timeseries(plain, loads(plain, steps=2))
