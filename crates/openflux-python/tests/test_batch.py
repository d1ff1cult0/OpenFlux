"""Batches must give what one solve at a time gives."""

import copy

import numpy as np
import openflux
import pytest
from test_corpus import ROOT

CASES = ROOT / "validation" / "cases" / "pglib"
OUTPUTS = openflux._OUTPUTS


@pytest.fixture(scope="module")
def net():
    return openflux.load(CASES / "pglib_opf_case118_ieee.m")


def row_equals(batch, i, single, atol):
    for name in ("vm_pu", "va_deg"):
        np.testing.assert_allclose(getattr(batch, name)[i], single.buses[name], rtol=0, atol=atol)
    for name in OUTPUTS[2:7]:
        np.testing.assert_allclose(
            getattr(batch, name)[i], single.branches[name], rtol=0, atol=1e3 * atol
        )
    for name in ("p_mw", "q_mvar"):
        np.testing.assert_allclose(
            getattr(batch, f"generator_{name}")[i], single.generators[name], rtol=0, atol=1e3 * atol
        )


def test_scenarios_equal_single_solves(net):
    doc = net.to_dict()
    p = np.array([load["p_mw"] for load in doc["loads"]])
    q = np.array([load["q_mvar"] for load in doc["loads"]])
    g = np.array([gen["p_mw"] for gen in doc["generators"]])
    scale = np.random.default_rng(1).uniform(0.7, 1.2, (40, len(p)))
    scale[7] = 50.0  # no solution
    gen = np.random.default_rng(2).uniform(0.8, 1.1, (40, len(g))) * g
    options = {"tolerance_pu": 1e-11}
    batch = openflux.solve_scenarios(
        net, load_p_mw=scale * p, load_q_mvar=scale * q, generator_p_mw=gen, outputs=OUTPUTS, **options
    )
    assert len(batch) == 40 and batch.vm_pu.shape == (40, 118)
    assert not batch.converged[7] and batch.status[7] in ("diverged", "not_converged")
    assert np.isnan(batch.vm_pu[7]).all() and np.isnan(batch.max_loading_percent[7])
    assert batch.converged.sum() == 39
    for i in (0, 3, 39):
        for k, load in enumerate(doc["loads"]):
            load["p_mw"], load["q_mvar"] = scale[i, k] * p[k], scale[i, k] * q[k]
        for k, generator in enumerate(doc["generators"]):
            generator["p_mw"] = gen[i, k]
        single = openflux.solve(openflux.Network.from_dict(doc), **options)
        row_equals(batch, i, single, 1e-9)
        assert batch.max_loading_percent[i] == pytest.approx(
            np.nanmax(single.branches["loading_percent"])
        )


def test_outages_equal_single_solves(net):
    options = {"tolerance_pu": 1e-11, "max_iterations": 20}
    batch = openflux.solve_outages(net, outputs=OUTPUTS, **options)
    assert len(batch) == 186 and batch.outages[5] == (5,)
    for i in range(0, 186):
        doc = net.to_dict()
        doc["branches"][i]["in_service"] = False
        single = openflux.solve(openflux.Network.from_dict(doc), **options)
        if batch.lost_load_mw[i]:  # one solve refuses a network with a dark part
            assert (batch.status[i], single.status) == ("converged", "invalid_network")
        else:
            assert batch.status[i] == single.status
        if single.converged:
            row_equals(batch, i, single, 1e-9)
    double = openflux.solve_outages(net, [(0, 1), [7], ()], threads=1)
    assert double.outages == [(0, 1), (7,), ()]
    np.testing.assert_allclose(double.vm_pu[1], batch.vm_pu[7], atol=1e-7)
    np.testing.assert_allclose(double.vm_pu[2], openflux.solve(net).buses["vm_pu"], atol=1e-12)


def test_results_do_not_depend_on_the_number_of_threads(net):
    one, many = (openflux.solve_outages(net, outputs=OUTPUTS, threads=n) for n in (1, 5))
    assert one.status.tolist() == many.status.tolist()
    for name in OUTPUTS:
        np.testing.assert_array_equal(getattr(one, name), getattr(many, name))


def test_reactive_limits_in_a_batch(net):
    batch = openflux.solve_outages(net, [()], enforce_q_limits=True)
    single = openflux.solve(net, enforce_q_limits=True)
    np.testing.assert_allclose(batch.vm_pu[0], single.buses["vm_pu"], atol=1e-9)


def test_bad_input(net):
    n = len(net.to_dict()["loads"])
    with pytest.raises(ValueError, match=rf"load_p_mw must have shape \(scenarios, {n}\)"):
        openflux.solve_scenarios(net, load_p_mw=np.zeros(n))
    with pytest.raises(ValueError, match=rf"load_q_mvar must have shape \(2, {n}\)"):
        openflux.solve_scenarios(net, load_p_mw=np.zeros((2, n)), load_q_mvar=np.zeros((3, n)))
    with pytest.raises(ValueError, match="at least one"):
        openflux.solve_scenarios(net)
    with pytest.raises(ValueError, match="generator_vm_pu is 0.0 in row 0, column 0; it must be above 0"):
        openflux.solve_scenarios(net, generator_vm_pu=np.zeros((1, len(net.to_dict()["generators"]))))
    with pytest.raises(ValueError, match="no branch 186"):
        openflux.solve_outages(net, [186])
    with pytest.raises(ValueError, match="counted from 0"):
        openflux.solve_outages(net, [-1])
    with pytest.raises(ValueError, match="unknown output"):
        openflux.solve_outages(net, [0], outputs=["voltage"])
    with pytest.raises(AttributeError, match="outputs="):
        _ = openflux.solve_outages(net, [0]).p_to_mw
    invalid = net.to_dict()
    for bus in invalid["buses"]:
        bus["kind"] = "pq"
    with pytest.raises(ValueError, match="validation error"):
        openflux.solve_scenarios(openflux.Network.from_dict(invalid), load_p_mw=np.zeros((1, n)))


def test_screening_agrees_with_the_solved_outages():
    net = openflux.load(CASES / "pglib_opf_case118_ieee.m")
    screened = openflux.screen(net)
    solved = openflux.solve_outages(net)
    table = screened.outages
    assert table["branches"].tolist() == solved.outages
    np.testing.assert_array_equal(table["status"], solved.status)
    both = solved.converged
    np.testing.assert_allclose(table["max_loading_percent"][both], solved.max_loading_percent[both], atol=1e-5)
    np.testing.assert_array_equal(
        table["max_loading_branch"][both], np.nanargmax(solved.loading_percent[both], axis=1)
    )
    # One outage cuts off a bus; the rest of the network is solved.
    split = solved.lost_load_mw > 0
    assert split.sum() == 1
    assert solved.lost_load_mw[split] == [20.0]
    dead = np.isnan(solved.vm_pu[split][0])
    assert solved.converged[split].all() and np.flatnonzero(dead).tolist() == [116]
    assert table["lost_buses"][split].tolist() == [(117,)]
    assert table["lost_load_mw"][split] == [20.0]
    assert not table["secure"][split].any()
    assert table["max_loading_branch"][table["status"] != "converged"].tolist() == [-1]
    first = screened.by_severity[0]
    assert table["status"][first] != "converged"
    assert sorted(screened.by_severity) == list(range(186))


def test_new_and_worse_overloads_are_told_apart():
    net = openflux.load(CASES / "pglib_opf_case118_ieee.m")
    base = openflux.solve(net).branches["loading_percent"]
    solved = openflux.solve_outages(net)
    table = openflux.screen(net).outages
    assert table["worse_overloads"].sum() > 0
    for k in np.flatnonzero(solved.converged):
        over = solved.loading_percent[k] > 100
        new, worse = over & (base <= 100), over & (base > 100) & (solved.loading_percent[k] > base + 5)
        assert (table["new_overloads"][k], table["worse_overloads"][k]) == (new.sum(), worse.sum())
        assert sorted(table["affected_branches"][k]) == np.flatnonzero(new | worse).tolist()


def test_missing_ratings_give_a_warning():
    document = openflux.load(CASES / "pglib_opf_case14_ieee.m").to_dict()
    for branch in document["branches"]:
        branch["rate_a_mva"] = None
    net = openflux.Network.from_dict(document)
    assert [i["code"] for i in openflux.check(net)["issues"]][-1] == "no_branch_ratings"
    with pytest.warns(UserWarning, match="no branch has a rating"):
        openflux.screen(net)
    with pytest.warns(UserWarning, match="no branch has a rating"):
        openflux.solve_profile(net, {"load": [1.0]})


def test_values_that_are_not_numbers_are_named(net):
    document = net.to_dict()
    document["loads"][3]["p_mw"] = float("nan")
    with pytest.raises(ValueError, match=r'loads\[3\]\["p_mw"\] is nan, not a finite number'):
        openflux.Network.from_dict(document)
    loads = np.full((3, len(document["loads"])), 10.0)
    loads[2, 5] = np.nan
    with pytest.raises(ValueError, match="load_p_mw is nan in row 2, column 5"):
        openflux.solve_scenarios(net, load_p_mw=loads)


def test_generator_outages_agree_with_single_solves(net):
    screened = openflux.screen(net, "generators", lost_generation="slack").outages
    generators = net.to_dict()["generators"]
    on = [k for k, g in enumerate(generators) if g.get("in_service", True)]
    assert screened["generators"].tolist() == [(k,) for k in on]
    assert screened["branches"].tolist() == [()] * len(on)
    for row, k in enumerate(on):
        document = net.to_dict()
        document["generators"][k]["in_service"] = False
        alone = openflux.solve(openflux.Network.from_dict(document))
        assert (screened["status"][row] == "converged") == alone.converged
        if alone.converged:
            loading = np.nanmax(alone.branches["loading_percent"])
            np.testing.assert_allclose(screened["max_loading_percent"][row], loading, atol=1e-5)


def test_named_outages_and_shared_generation():
    net = openflux.load(CASES / "pglib_opf_case118_ieee.m")
    outages = [{"name": "Unit and line", "branches": [3], "generators": [4]}, 7, {"generators": [4]}]
    table = openflux.screen(net, outages).outages
    assert table["name"].tolist() == ["Unit and line", "", ""]
    assert table["branches"].tolist() == [(3,), (7,), ()]
    assert table["generators"].tolist() == [(4,), (), (4,)]
    output = openflux.solve(net).generators["p_mw"][4]
    np.testing.assert_allclose(table["lost_generation_mw"], [output, 0, output])
    assert openflux.screen(net, "all").summary["outages"] == 186 + 54
    for wrong, message in (
        ([{"generators": [54]}], "no generator 54"),
        ([{"generators": [-1]}], "counted from 0"),
        ([{"generator": [1]}], "name, branches and generators"),
        ("everything", "unknown outages"),
    ):
        with pytest.raises(ValueError, match=message):
            openflux.screen(net, wrong)
    with pytest.raises(ValueError, match="lost_generation"):
        openflux.screen(net, lost_generation="none")


def test_screening_with_another_overload_limit(net):
    usual, short_time = openflux.screen(net), openflux.screen(net, overload_percent=120)
    loading = openflux.solve(net).branches["loading_percent"]
    assert usual.document["base"]["overloads"] == (loading > 100).sum()
    assert short_time.document["base"]["overloads"] == (loading > 120).sum()
    assert short_time.summary["secure"] > usual.summary["secure"]
    with pytest.raises(ValueError, match="overload_percent"):
        openflux.screen(net, overload_percent=0)


def test_outages_judged_by_rating_b():
    net = openflux.load(ROOT / "validation/cases/pglib/pglib_opf_case24_ieee_rts.m")
    result = openflux.screen(net, outage_rating="b")
    branches = net.to_dict()["branches"]
    a, b = (np.array([branch[f"rate_{r}_mva"] for branch in branches]) for r in "ab")
    assert (b > a).all()
    solved = openflux.solve_outages(net)
    loading = solved.loading_percent * a / b
    before = openflux.solve(net).branches["loading_percent"] * a / b
    row = result.outages
    for k in range(len(branches)):
        if solved.converged[k]:
            assert row["max_loading_percent"][k] == pytest.approx(np.nanmax(loading[k]), rel=1e-9)
            assert row["new_overloads"][k] == ((loading[k] > 100) & (before <= 100)).sum()
    assert result.document["base"] == openflux.screen(net).document["base"]
    assert result.summary["secure"] > openflux.screen(net).summary["secure"]

    together = openflux.screen_scenarios(net, load_p_mw=[[load["p_mw"] for load in net.to_dict()["loads"]]], outage_rating="b")
    np.testing.assert_allclose(together.max_loading_percent[0], row["max_loading_percent"], rtol=1e-9)
    doc = net.to_dict()
    for branch in doc["branches"]:
        del branch["rate_b_mva"]
    with pytest.raises(ValueError, match="has a rating B"):
        openflux.screen(openflux.Network.from_dict(doc), outage_rating="b")


def test_scenarios_screened_together_equal_single_screenings():
    net = openflux.load(CASES / "pglib_opf_case118_ieee.m")
    doc = net.to_dict()
    load = np.array([l["p_mw"] for l in doc["loads"]])
    generation = np.array([g["p_mw"] for g in doc["generators"]])
    factors = np.array([0.7, 1.0, 50.0, 1.05])
    tables = {"load_p_mw": np.outer(factors, load), "generator_p_mw": np.outer(factors, generation)}
    together = openflux.screen_scenarios(net, "all", **tables, threads=3)
    assert "240 outages in 4 scenarios" in repr(together)
    assert list(together.converged) == [True, True, False, True]
    assert not together.secure[2].any() and np.isnan(together.max_loading_percent[2]).all()
    assert (together.worst_outage[2] == -1).all()
    assert together.outages[0] == {"branches": [0], "generators": []}
    for row in (0, 1, 3):
        for unit, p in zip(doc["loads"], factors[row] * load, strict=True):
            unit["p_mw"] = p
        for unit, p in zip(doc["generators"], factors[row] * generation, strict=True):
            unit["p_mw"] = p
        alone = openflux.screen(openflux.Network.from_dict(doc), "all")
        t = alone.outages
        assert (together.secure[row] == t["secure"]).all()
        assert (together.solved[row] == (t["status"] == "converged")).all()
        violations = t["new_overloads"] + t["worse_overloads"] + t["new_voltage_violations"]
        assert (together.violations[row] == violations).all()
        assert (together.max_loading_branch[row] == t["max_loading_branch"]).all()
        for name in ("max_loading_percent", "vm_min_pu", "vm_max_pu", "lost_load_mw", "missing_generation_mw"):
            np.testing.assert_allclose(getattr(together, name)[row], t[name], atol=1e-9)
        assert together.base_max_loading_percent[row] == pytest.approx(alone.base["max_loading_percent"])
        assert together.base_violations[row] == alone.base["overloads"] + alone.base["voltage_violations"]
        # The worst outage of a branch, by solving that outage.
        branch = int(np.nanargmax(together.worst_loading_percent[row]))
        worst = together.outages[together.worst_outage[row, branch]]
        assert not worst["generators"]
        after = openflux.solve_outages(openflux.Network.from_dict(doc), [worst["branches"]])
        loading = after.loading_percent[0, branch]
        assert loading == pytest.approx(together.worst_loading_percent[row, branch], abs=1e-5)
        assert loading == pytest.approx(np.nanmax(t["max_loading_percent"]), abs=1e-5)


def test_loading_by_current(net):
    result = openflux.solve(net)
    volts = dict(zip(result.buses["id"], result.buses["vm_pu"], strict=True))
    ends = [
        np.hypot(result.branches[f"p_{side}_mw"], result.branches[f"q_{side}_mvar"])
        / [volts[bus] for bus in result.branches[side]]
        for side in ("from", "to")
    ]
    rating = np.array([b.get("rate_a_mva") or np.nan for b in net.to_dict()["branches"]], dtype=float)
    expected = 100 * np.maximum(*ends) / rating
    keep = {"load_p_mw": [[load["p_mw"] for load in net.to_dict()["loads"]]]}
    by_current = openflux.screen_scenarios(net, [], loading="current", **keep).worst_loading_percent[0]
    np.testing.assert_allclose(by_current, expected, atol=1e-6)
    by_power = openflux.screen_scenarios(net, [], **keep).worst_loading_percent[0]
    np.testing.assert_allclose(by_power, result.branches["loading_percent"], atol=1e-6)
    assert np.nanmax(np.abs(by_current - by_power)) > 1
    with pytest.raises(ValueError, match="unknown loading"):
        openflux.screen(net, loading="heat")


def test_screening_options():
    net = openflux.load(CASES / "pglib_opf_case14_ieee.m")
    assert openflux.screen(net, pairs=True).summary["outages"] == 190
    some = openflux.screen(net, [0, (1, 2)], method="dc")
    assert some.outages["branches"].tolist() == [(0,), (1, 2)]
    assert np.isnan(some.outages["vm_min_pu"]).all()
    with pytest.raises(ValueError, match="either outages or pairs"):
        openflux.screen(net, [0], pairs=True)
    with pytest.raises(ValueError, match="no branch 20"):
        openflux.screen(net, [20])
    with pytest.raises(ValueError, match="unknown method"):
        openflux.screen(net, method="xx")


def test_capacity_in_scenarios_equals_single_studies():
    net = openflux.load(CASES / "pglib_opf_case14_ieee.m")
    doc = net.to_dict()
    load = np.array([l["p_mw"] for l in doc["loads"]])
    factors = np.array([0.4, 50.0, 0.8])
    options = {"buses": [9, 14, 4], "outages": "branches", "q_per_p": 0.1, "max_mw": 400}
    together = openflux.capacity_scenarios(net, "load", load_p_mw=np.outer(factors, load), **options, threads=2)
    assert "3 buses in 3 scenarios" in repr(together)
    assert list(together.converged) == [True, False, True] and list(together.buses) == [9, 14, 4]
    assert np.isnan(together.max_mw[1]).all() and (together.outage[1] == -1).all()
    for row in (0, 2):
        for unit, p in zip(doc["loads"], factors[row] * load, strict=True):
            unit["p_mw"] = p
        alone = openflux.connection_capacity(openflux.Network.from_dict(doc), "load", **options)
        for name in ("limit", "branch", "limit_bus", "outage"):
            assert (getattr(together, name)[row] == alone.buses[name]).all()
        np.testing.assert_allclose(together.max_mw[row], alone.buses["max_mw"], rtol=1e-9)
    assert (together.outage[[0, 2]] >= 0).any() and len(together.outages) == len(doc["branches"])
    # The load of the network, not of each scenario, is the largest power by default.
    given = openflux.capacity_scenarios(net, load_p_mw=0.5 * load[None], max_mw=load.sum())
    default = openflux.capacity_scenarios(net, load_p_mw=0.5 * load[None])
    np.testing.assert_allclose(default.max_mw, given.max_mw, rtol=1e-12)
    with pytest.raises(ValueError, match="no bus 99"):
        openflux.capacity_scenarios(net, load_p_mw=load[None], buses=[99])


@pytest.mark.parametrize("threads", [1, 3])
def test_ctrl_c_stops_a_long_study(threads):
    import _thread
    import threading
    import time

    network = openflux.load("example:ieee118")
    count = 2_000_000 // len(network.to_dict()["loads"])
    loads = np.tile([load["p_mw"] for load in network.to_dict()["loads"]], (count, 1))
    before = openflux.solve_scenarios(network, load_p_mw=loads[:3]).vm_pu
    timer = threading.Timer(0.3, _thread.interrupt_main)
    timer.start()
    started = time.monotonic()
    with pytest.raises(KeyboardInterrupt):
        while time.monotonic() - started < 60:
            openflux.solve_scenarios(network, load_p_mw=loads, threads=threads)
    assert time.monotonic() - started < 5
    np.testing.assert_array_equal(openflux.solve_scenarios(network, load_p_mw=loads[:3]).vm_pu, before)


def test_the_loading_of_a_batch_can_be_that_of_the_current():
    net = openflux.load("example:ieee14")
    document = net.to_dict()
    for branch in document["branches"]:
        branch["rate_a_mva"] = 100.0
    net = openflux.Network.from_dict(document)
    names = ["loading_percent", "p_from_mw", "q_from_mvar", "p_to_mw", "q_to_mvar", "vm_pu"]
    power, current = (openflux.solve_outages(net, [[], [2]], outputs=names, loading=by) for by in ("power", "current"))
    at = {bus["id"]: k for k, bus in enumerate(document["buses"])}
    ends = [[at[b[end]] for b in document["branches"]] for end in ("from", "to")]
    s = [np.hypot(power.p_from_mw, power.q_from_mvar), np.hypot(power.p_to_mw, power.q_to_mvar)]
    np.testing.assert_allclose(np.nan_to_num(power.loading_percent), np.maximum(*s), atol=1e-9)
    amps = [flow / power.vm_pu[:, end] for flow, end in zip(s, ends, strict=True)]
    np.testing.assert_allclose(np.nan_to_num(current.loading_percent), np.maximum(*amps), atol=1e-9)
    with pytest.raises(ValueError, match='unknown loading "amps"'):
        openflux.solve_outages(net, [0], loading="amps")
    with pytest.raises(ValueError, match='unknown output "loading"; choose from vm_pu, va_deg, loading_percent'):
        openflux.solve_outages(net, [0], outputs=["loading"])


def test_branches_with_other_parameters(net):
    doc = net.to_dict()
    k = next(i for i, b in enumerate(doc["branches"]) if b.get("tap_ratio", 1.0) != 1.0)
    options = {k: [{}, {"tap_ratio": 0.9}, {"phase_shift_deg": 5.0, "r_pu": 0.01}, {"g_from_pu": 0.1, "b_to_pu": 0.2}], 3: [{}, {"x_pu": 0.2}]}
    choice = np.array([[0, 0], [1, 0], [2, 1], [3, 0], [0, 1]])
    outputs = ["vm_pu", "va_deg", "p_from_mw"]
    batch = openflux.solve_scenarios(net, branch_options=options, branch_choice=choice, outputs=outputs)
    screened = openflux.screen_scenarios(net, [7, 8], branch_options=options, branch_choice=choice)
    room = openflux.capacity_scenarios(net, branch_options=options, branch_choice=choice, buses=[5], max_mw=100.0)
    for row, chosen in enumerate(choice):
        one = copy.deepcopy(doc)
        for (branch, sets), j in zip(options.items(), chosen, strict=True):
            new = dict(sets[j])
            g, b = new.pop("g_from_pu", 0.0), new.pop("b_to_pu", 0.0)
            one["branches"][branch] |= new
            base = doc["base_mva"]
            one["shunts"] += [
                {"bus": one["branches"][branch]["from"], "g_mw": g * base, "b_mvar": 0.0},
                {"bus": one["branches"][branch]["to"], "g_mw": 0.0, "b_mvar": b * base},
            ]
        alone = openflux.Network.from_dict(one)
        result = openflux.solve(alone)
        np.testing.assert_allclose(batch.vm_pu[row], result.buses["vm_pu"], atol=1e-8)
        np.testing.assert_allclose(batch.p_from_mw[row], result.branches["p_from_mw"], atol=1e-5)
        table = openflux.screen(alone, [7, 8]).outages
        outages = {b[0]: loading for b, loading in zip(table["branches"], table["max_loading_percent"], strict=True)}
        np.testing.assert_allclose(screened.max_loading_percent[row], [outages[7], outages[8]], atol=1e-5)
        np.testing.assert_allclose(room.max_mw[row], openflux.connection_capacity(alone, buses=[5], max_mw=100.0).buses["max_mw"], atol=1e-2)

    for arguments, message in (
        ({"branch_options": options}, "belong together"),
        ({"branch_options": options, "branch_choice": [[0]]}, r"shape \(scenarios, 2\)"),
        ({"branch_options": options, "branch_choice": [[4, 0]]}, f"branch {k} must be from 0 to 3"),
        ({"branch_options": options, "branch_choice": [[0.5, 0.0]]}, "whole numbers"),
        ({"branch_options": {999: [{}]}, "branch_choice": [[0]]}, "no branch 999"),
        ({"branch_options": {3: [{"tap": 1.0}]}, "branch_choice": [[0]]}, "unknown parameter 'tap'"),
        ({"branch_options": {3: [{"tap_ratio": 0.0}]}, "branch_choice": [[0]]}, "branch 3 has parameters that are not valid"),
    ):
        with pytest.raises(ValueError, match=message):
            openflux.solve_scenarios(net, **arguments)


def test_every_scenario_has_its_own_outages(net):
    branches = net.to_dict()["branches"]
    count = len(branches)
    rng = np.random.default_rng(5)
    out = (rng.random((60, count)) < 0.015).astype(int)
    out[0] = 0
    ends = [i for b in branches for i in (b["from"], b["to"])]
    lonely = {b["id"] for b in net.to_dict()["buses"] if b["kind"] == "pq" and ends.count(b["id"]) == 1}
    single = next(k for k, b in enumerate(branches) if lonely & {b["from"], b["to"]})
    out[1] = np.eye(count, dtype=int)[single]  # cuts off a bus without a generator
    options = {k: [{}, {"in_service": False}] for k in range(count)}
    batch = openflux.solve_scenarios(net, branch_options=options, branch_choice=out, outputs=openflux._OUTPUTS)
    alone = openflux.solve_outages(net, [np.flatnonzero(row).tolist() for row in out], outputs=openflux._OUTPUTS)
    assert batch.converged[0] and not batch.converged[1]
    whole = alone.lost_load_mw == 0
    assert (batch.converged[whole] == alone.converged[whole]).all() and batch.converged.sum() > 30
    both = np.flatnonzero(batch.converged & alone.converged)
    for name in ("vm_pu", "va_deg", "p_from_mw", "q_to_mvar", "generator_q_mvar", "loading_percent"):
        np.testing.assert_allclose(getattr(batch, name)[both], getattr(alone, name)[both], atol=1e-5, err_msg=name)

    # The other studies start from the network of the scenario as well.
    lines, choice = {9: [{}, {"in_service": False}]}, [[0], [1]]
    screened = openflux.screen_scenarios(net, [12, 40], branch_options=lines, branch_choice=choice)
    room = openflux.capacity_scenarios(net, branch_options=lines, branch_choice=choice, buses=[5], max_mw=100.0)
    document = net.to_dict()
    document["branches"][9]["in_service"] = False
    for row, one in enumerate((net, openflux.Network.from_dict(document))):
        loading = openflux.screen(one, [12, 40]).outages["max_loading_percent"]
        np.testing.assert_allclose(screened.max_loading_percent[row], loading, atol=1e-5)
        most = openflux.connection_capacity(one, buses=[5], max_mw=100.0).buses["max_mw"]
        np.testing.assert_allclose(room.max_mw[row], most, atol=1e-2)

    off = openflux.Network.from_dict(document)
    same = openflux.solve_scenarios(off, branch_options={9: [{}, {"r_pu": 0.1}]}, branch_choice=[[0], [1]])
    np.testing.assert_allclose(same.vm_pu, np.tile(openflux.solve(off).buses["vm_pu"], (2, 1)), atol=1e-8)
    with pytest.raises(ValueError, match="branch 9 is out of service in the network, and stays so"):
        openflux.solve_scenarios(off, branch_options={9: [{"in_service": True}]}, branch_choice=[[0]])


def test_batches_become_data_frames(net):
    pytest.importorskip("pandas")
    load = np.outer([0.5, 1.0, 50.0], net.loads["p_mw"])
    batch = openflux.solve_scenarios(net, load_p_mw=load, outputs=["loading_percent", "vm_pu", "generator_p_mw"])
    frame = batch.to_pandas()
    assert frame.shape == (3, 186 + 118 + len(net.generators["bus"])) and frame.index.name == "scenario"
    position = net.buses["id"].tolist().index(38)
    np.testing.assert_array_equal(frame["vm_pu"][38], batch.vm_pu[:, position])
    np.testing.assert_array_equal(frame["loading_percent", 7], batch.loading_percent[:, 7])
    np.testing.assert_array_equal(frame["generator_p_mw"], batch.generator_p_mw)
    assert frame.isna().all(axis=1).tolist() == [False, False, True] and len(frame[batch.converged]) == 2
    outages = openflux.solve_outages(net, [3, (3, 8)], outputs=[])
    assert outages.to_pandas().shape == (2, 0) and outages.to_pandas().index.name == "outage"

    screened = openflux.screen_scenarios(net, [3, 7, (3, 8)], load_p_mw=load[:2])
    frame = screened.to_pandas()
    assert len(frame) == 6 and frame.index.names == ["scenario", "outage"]
    for name in frame:
        for scenario, outage in ((0, 0), (1, 2)):
            np.testing.assert_array_equal(frame.loc[(scenario, outage), name], getattr(screened, name)[scenario, outage])
    assert frame.secure.dtype == bool and frame.max_loading_branch.dtype == np.int64

    room = openflux.capacity_scenarios(net, load_p_mw=load[:2], buses=[38, 5], max_mw=100)
    frame = room.to_pandas()
    np.testing.assert_array_equal(frame.max_mw.xs(5, level="bus"), room.max_mw[:, 1])
    assert frame.limit.loc[(1, 38)] == room.limit[1, 0]
