"""Load profiles must give what one solve at a time gives, from every kind of input."""

import numpy as np
import openflux
import pytest
from test_corpus import ROOT

HOURS = 60
LOAD = 0.7 + 0.5 * np.sin(np.arange(HOURS) / 9) ** 2
PLANT = np.arange(HOURS) % 45 + 0.1


@pytest.fixture(scope="module")
def net():
    return openflux.load(ROOT / "validation" / "cases" / "pglib" / "pglib_opf_case14_ieee.m")


@pytest.fixture(scope="module")
def result(net):
    return openflux.solve_profile(net, {"load": LOAD, "generation_mw@2": PLANT})


def test_steps_equal_single_solves(net, result):
    assert result.converged and result.summary["steps"] == HOURS
    steps = result.steps
    np.testing.assert_array_equal(steps["step"], np.arange(HOURS))
    assert list(steps["time"][:2]) == ["0", "1"]
    for i in (0, 14, HOURS - 1):
        profile = {"load": LOAD, "generation_mw@2": PLANT}
        single = openflux.solve(openflux.network_at(net, profile, i))
        assert single.generators["p_mw"][1] == pytest.approx(PLANT[i])
        assert steps["load_mw"][i] == pytest.approx(259 * LOAD[i])
        assert steps["vm_min_pu"][i] == pytest.approx(single.buses["vm_pu"].min(), abs=1e-7)
        loading = single.branches["loading_percent"]
        assert steps["max_loading_percent"][i] == pytest.approx(np.nanmax(loading), abs=1e-5)
        assert steps["max_loading_branch"][i] == np.nanargmax(loading)
    top = result.branches["max_loading_percent"].argmax()
    when = result.branches["max_loading_step"][top]
    assert steps["max_loading_branch"][when] == top
    low = result.buses["vm_min_pu"].argmin()
    assert result.buses["vm_min_step"][low] == steps["vm_min_pu"].argmin()
    assert sorted(result.by_severity) == list(range(HOURS))
    assert "of 60 steps within limits" in repr(result)


def test_frames_and_files_are_the_same(net, result, tmp_path):
    pd = pytest.importorskip("pandas")
    frame = pd.DataFrame({"load": LOAD, "generation_mw@2": PLANT})
    assert openflux.solve_profile(net, frame).document == result.document
    path = tmp_path / "profile.csv"
    frame.to_csv(path, index_label="time", sep=";", decimal=",", encoding="utf-8-sig")
    assert openflux.solve_profile(net, path, threads=1).document == result.document
    hours = pd.date_range("2030-01-01", periods=HOURS, freq="h")
    dated = openflux.solve_profile(net, frame.set_index(hours))
    assert dated.steps["time"][1] == "2030-01-01 01:00:00"


def test_generation_can_stay_fixed(net):
    heavy = {"load": [1.2]}
    fixed = openflux.solve_profile(net, heavy, generation_follows_load=False)
    follows = openflux.solve_profile(net, heavy)
    assert fixed.steps["slack_mw"][0] > follows.steps["slack_mw"][0] + 5


def test_mistakes_raise(net):
    for profile, message in [
        ({"wind": [1.0]}, "unknown column"),
        ({"load": [1.0, float("nan")]}, "line 3"),
        ({"load": [1.0], "generation": [1.0, 2.0]}, "same length"),
        ({}, "same length"),
        ({"load@999": [1.0]}, "bus 999"),
    ]:
        with pytest.raises(ValueError, match=message):
            openflux.solve_profile(net, profile)
    with pytest.raises(TypeError):
        openflux.solve_profile(net, [1.0, 2.0])
    with pytest.raises(FileNotFoundError):
        openflux.solve_profile(net, "nowhere.csv")
    for step in (-1, 1):
        with pytest.raises(ValueError, match="step"):
            openflux.network_at(net, {"load": [1.0]}, step)


def test_steps_without_a_solution_are_reported(net):
    result = openflux.solve_profile(net, {"load": [1.0, 50.0]})
    assert result.converged and result.summary["without_solution"] == 1
    assert result.steps["status"][1] != "converged" and np.isnan(result.steps["vm_min_pu"][1])
    assert result.steps["max_loading_branch"][1] == -1 and result.by_severity[0] == 1
