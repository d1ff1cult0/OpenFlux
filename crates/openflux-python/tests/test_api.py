"""Behaviour of the Python package on small networks."""

import base64
import json
import math
import pickle
import sys
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import openflux
import pytest

PGLIB = Path(__file__).parents[3] / "validation/cases/pglib"
RAW_FILES = Path(__file__).parents[2] / "openflux-io/tests/data/powermodels"
DOCUMENT = {
    "format": "openflux.network",
    "version": 0,
    "name": "two buses",
    "base_mva": 100,
    "buses": [
        {"id": 10, "kind": "slack", "base_kv": 110},
        {"id": 20, "kind": "pq", "base_kv": 110},
    ],
    "branches": [{"from": 10, "to": 20, "r_pu": 0.0, "x_pu": 0.1}],
    "generators": [{"bus": 10, "p_mw": 0}],
    "loads": [{"bus": 20, "p_mw": 50, "q_mvar": 20}],
    "shunts": [],
}


@pytest.fixture
def net():
    return openflux.Network.from_dict(DOCUMENT)


def with_load(p_mw):
    return openflux.Network.from_dict({**DOCUMENT, "loads": [{"bus": 20, "p_mw": p_mw}]})


def test_network_round_trips(net, tmp_path):
    assert net.name == "two buses" and net.base_mva == 100.0
    assert "2 buses, 1 branches" in repr(net)
    again = openflux.Network.from_dict(net.to_dict())
    assert again.to_json() == net.to_json() == pickle.loads(pickle.dumps(net)).to_json()
    path = tmp_path / "net.json"
    path.write_text(net.to_json())
    target = tmp_path / "out.json"
    assert openflux.convert(path, target) == json.loads(target.read_text()) == net.to_dict()


def test_ac_solution_as_arrays(net):
    r = openflux.solve(net, tolerance_pu=1e-12)
    assert r.converged and r.iterations > 0
    # Closed form: V^4 + V^2 (2 Q x - 1) + x^2 (P^2 + Q^2) = 0.
    x, p, q = 0.1, 0.5, 0.2
    b = 2 * q * x - 1
    v = math.sqrt((-b + math.sqrt(b * b - 4 * x * x * (p * p + q * q))) / 2)
    assert r.buses["vm_pu"].dtype == np.float64
    np.testing.assert_allclose(r.buses["vm_pu"], [1.0, v], atol=1e-12)
    assert r.buses["id"].tolist() == [10, 20] and r.buses["kind"].tolist() == ["slack", "pq"]
    assert np.isnan(r.branches["loading_percent"]).all()
    assert r.reproducibility["options"]["tolerance_pu"] == 1e-12


def test_dc_solution(net):
    r = openflux.solve(net, "dc")
    np.testing.assert_allclose(r.branches["p_from_mw"], [50.0], atol=1e-9)


def test_numpy_values_are_accepted_in_documents():
    assert openflux.solve(with_load(np.float64(50))).converged


def test_maximum_loading(net):
    r = openflux.maximum_loading(net)
    p_max = 100 * (math.sqrt(0.4**2 + 1) - 0.4) / 0.2
    assert r.summary["max_load_mw"] == pytest.approx(p_max, abs=1e-6)
    assert r.critical_bus == 20
    assert r.curve_vm_pu.shape == (len(r.curve_lambda), 2)
    assert r.curve_lambda[-1] == r.lambda_max and np.all(np.diff(r.curve_lambda) >= 0)
    np.testing.assert_allclose(r.curve_load_mw, 50 * (1 + r.curve_lambda))
    np.testing.assert_array_equal(r.nose.buses["vm_pu"], r.buses["vm_nose_pu"])


def test_a_failed_solve_has_a_status_and_no_values():
    for r in (openflux.solve(with_load(5000)), openflux.maximum_loading(with_load(5000))):
        assert not r.converged and r.status in ("not_converged", "diverged")
        with pytest.raises(openflux.NotConvergedError, match=r.status):
            _ = r.buses
    assert openflux.maximum_loading(with_load(0)).status == "continuation_failed"


def test_check_reports_errors():
    assert openflux.check(openflux.Network.from_dict(DOCUMENT))["ok"]
    pq = [{**b, "kind": "pq"} for b in DOCUMENT["buses"]]
    report = openflux.check(openflux.Network.from_dict({**DOCUMENT, "buses": pq}))
    assert not report["ok"]
    assert "island_without_slack" in {i["code"] for i in report["issues"]}


def test_bad_input_raises(net, tmp_path):
    with pytest.raises(FileNotFoundError, match="nowhere"):
        openflux.load(tmp_path / "nowhere.m")
    with pytest.raises(ValueError):
        openflux.Network.from_json("{")
    with pytest.raises(ValueError):
        openflux.Network.from_dict({**DOCUMENT, "colour": "red"})
    with pytest.raises(ValueError):
        openflux.Network.from_matpower("mpc = [")
    with pytest.raises(ValueError, match="unknown method"):
        openflux.solve(net, "newton")
    with pytest.raises(ValueError, match="tolerance_pu"):
        openflux.solve(net, tolerance_pu=float("nan"))
    with pytest.raises(ValueError, match="unknown direction"):
        openflux.maximum_loading(net, "up")
    with pytest.raises(TypeError):
        openflux.solve(DOCUMENT)


def test_solves_run_in_threads(net):
    expected = openflux.solve(net).document
    with ThreadPoolExecutor(4) as pool:
        assert all(r.document == expected for r in pool.map(openflux.solve, [net] * 64))


def test_examples_are_part_of_the_package():
    net = openflux.load("example:ieee118")
    assert net.to_dict() == openflux.load(PGLIB / "pglib_opf_case118_ieee.m").to_dict()
    with pytest.raises(ValueError, match="example:ieee14"):
        openflux.load("example:mars")


def test_a_printed_result_shows_the_main_values():
    net = openflux.load("example:ieee118")
    result = openflux.solve(net)
    assert str(result).splitlines() == [
        "pglib_opf_case118_ieee: 118 buses, 186 branches, AC power flow, 4 iterations",
        "load        4242.0 MW",
        "generation  4486.1 MW, losses 244.1 MW",
        f"voltage     0.954 pu at bus 38 to 1.016 pu at bus {result.buses['id'][result.buses['vm_pu'].argmax()]}",
        "loading     at most 196.7 %, branch 69-77; 10 overloaded",
    ]
    assert "voltage" not in str(openflux.solve(net, "dc"))
    assert "loading" not in str(openflux.solve(openflux.Network.from_dict(DOCUMENT)))
    assert "iteration" in str(openflux.solve(net, max_iterations=1))


def test_a_psse_file_keeps_areas_and_identifiers(tmp_path):
    net = openflux.load(RAW_FILES / "case24.raw")
    net.save(tmp_path / "again.raw")
    before, after = net.to_dict(), openflux.load(tmp_path / "again.raw").to_dict()
    assert {bus.get("area", 1) for bus in before["buses"]} == {1, 2, 3, 4}
    for table in ("buses", "generators", "loads"):
        assert before[table] == after[table]

    def circuits(doc):
        return sorted((b["from"], b["to"], b["id"], b["rate_b_mva"]) for b in doc["branches"])

    assert circuits(before) == circuits(after)


def test_a_psse_file_says_what_it_leaves_out():
    path = RAW_FILES / "three_winding_mag_test.raw"
    with pytest.warns(UserWarning, match="magnetizing admittances"):
        net = openflux.load(path)
    assert net.name == "three_winding_mag_test" and len(net.notes) == 2
    assert openflux.solve(net).buses["vm_pu"][0] == pytest.approx(1.0965, abs=5e-4)
    with pytest.warns(UserWarning):
        same = openflux.Network.from_psse(path.read_text(), net.name)
    assert same.to_dict() == net.to_dict()
    # The notes belong to the import, not to the document.
    assert openflux.Network.from_dict(net.to_dict()).notes == []
    with pytest.raises(ValueError, match="version 28"):
        openflux.Network.from_psse("0,100,28\n\n\n1,'A',400,3\n0\n")


def test_a_network_is_saved_as_a_matpower_case(tmp_path):
    with pytest.warns(UserWarning, match="magnetizing admittances"):
        net = openflux.load(RAW_FILES / "three_winding_mag_test.raw")
    net.save(tmp_path / "grid.m")
    net.save(tmp_path / "grid.json")
    same = openflux.load(tmp_path / "grid.m")
    assert openflux.load(tmp_path / "grid.json").to_dict() == net.to_dict()
    voltages = openflux.solve(net).buses["vm_pu"]
    assert openflux.solve(same).buses["vm_pu"] == pytest.approx(voltages, abs=1e-12)
    openflux.convert(tmp_path / "grid.json", tmp_path / "converted.m")
    assert (tmp_path / "converted.m").read_text() == (tmp_path / "grid.m").read_text()
    with pytest.raises(ValueError, match="expected .m, .raw or .json"):
        net.save(tmp_path / "grid.txt")

    doc = net.to_dict()
    doc["loads"][0]["in_service"] = False
    with pytest.warns(UserWarning, match="left out 1 load that is out of service"):
        text = openflux.Network.from_dict(doc).to_matpower("Source: a test")
    assert "\n% Source: a test\n" in text


def test_a_network_is_saved_as_a_psse_file(tmp_path):
    net = openflux.load("example:ieee118")
    with pytest.warns(UserWarning, match="charging of 2 transformers as shunts"):
        net.save(tmp_path / "grid.raw")
    same = openflux.load(tmp_path / "grid.raw")
    voltages = openflux.solve(net).buses["vm_pu"]
    assert openflux.solve(same).buses["vm_pu"] == pytest.approx(voltages, abs=1e-12)

    doc = openflux.load("example:ieee14").to_dict()
    doc["loads"][0].update(const_z_p_percent=30, const_i_p_percent=20)
    text = openflux.Network.from_dict(doc).to_psse("Source: a test")
    assert text.startswith("0, 100.0, 33, ")
    assert text.splitlines()[2] == "Source: a test"
    p = doc["loads"][0]["p_mw"]
    fields = next(l for l in text.split("BEGIN LOAD DATA")[1].splitlines() if l.startswith("2, ")).split(", ")
    assert [float(fields[k]) for k in (5, 7, 9)] == pytest.approx([p * 0.5, p * 0.2, p * 0.3])


def test_balance_makes_an_unsolvable_dispatch_solvable():
    path = Path(__file__).parents[3] / "validation/cases/pglib/pglib_opf_case300_ieee.m"
    net = openflux.load(path)
    assert not openflux.solve(net).converged
    balanced = openflux.balance(net)
    r = openflux.solve(balanced)
    assert r.converged
    set_points = sum(g["p_mw"] for g in balanced.to_dict()["generators"] if g["in_service"])
    assert set_points == pytest.approx(r.summary["generation_mw"], abs=1e-3)
    with pytest.raises(openflux.NotConvergedError, match="generation_limits"):
        doc = net.to_dict()
        for g in doc["generators"]:
            g["p_max_mw"] = min(g["p_max_mw"], g["p_mw"])
        openflux.balance(openflux.Network.from_dict(doc))


def test_connection_capacity_matches_the_closed_form():
    # Without reactive load on a lossless line, V2 = cos d and P = V2 sin d / x.
    network = openflux.Network.from_dict(DOCUMENT | {"loads": []})
    with pytest.warns(UserWarning):
        result = openflux.connection_capacity(network, "load", max_mw=1000)
    exact = 100 * 0.9 * math.sqrt(1 - 0.9**2) / 0.1
    assert result.buses["bus"].tolist() == [10, 20]
    assert exact * 0.9985 < result.buses["max_mw"][1] <= exact
    assert result.buses["limit"].tolist() == ["", "voltage"]
    assert result.buses["limit_bus"].tolist() == [-1, 20]
    assert result.max_considered_mw == 1000
    assert "load at 2 buses" in repr(result)


def test_connection_capacity_after_outages():
    network = openflux.load(PGLIB / "pglib_opf_case14_ieee.m")
    base = openflux.connection_capacity(network, "load")
    secure = openflux.connection_capacity(network, "load", outages="branches")
    assert np.all(secure.buses["max_mw"] <= base.buses["max_mw"])
    assert np.all(base.buses["outage"] == -1) and base.outages == []
    worst = secure.outages[secure.buses["outage"][3]]
    assert worst == {"branches": [0], "generators": []}
    one = openflux.connection_capacity(network, "load", outages=[0], buses=[4])
    assert one.buses["max_mw"][0] == secure.buses["max_mw"][3]
    for wrong in ({"direction": "both"}, {"buses": [99]}, {"max_mw": -1}, {"balance": "x"}):
        with pytest.raises(ValueError):
            openflux.connection_capacity(network, **wrong)


def test_connection_capacity_with_the_rating_after_an_outage():
    network = openflux.load(PGLIB / "pglib_opf_case24_ieee_rts.m")
    options = {"outages": "branches", "buses": [1, 3, 10, 11, 24]}
    base = openflux.connection_capacity(network, "generation", buses=options["buses"]).buses["max_mw"]
    on_a = openflux.connection_capacity(network, "generation", **options)
    on_b = openflux.connection_capacity(network, "generation", outage_rating="b", **options)
    assert np.all(on_a.buses["max_mw"] <= on_b.buses["max_mw"])
    assert np.any(on_a.buses["max_mw"] < 0.99 * on_b.buses["max_mw"])
    assert np.all(on_b.buses["max_mw"] <= base)
    assert on_b.document["reproducibility"]["options"]["outage_rating"] == "b"

    # The screening agrees: with the capacity nothing new is violated after the outage that sets
    # the limit, and with 1 % more something is.
    def violations(mw, bus, outage):
        document = network.to_dict()
        document["loads"].append({"bus": bus, "p_mw": -mw})
        screened = openflux.screen(openflux.Network.from_dict(document), [outage], outage_rating="b")
        table = screened.outages
        return int(table["new_overloads"][0] + table["worse_overloads"][0] + table["new_voltage_violations"][0])

    checked = 0
    for k, bus in enumerate(on_b.buses["bus"].tolist()):
        if on_b.buses["limit"][k] != "loading" or on_b.buses["outage"][k] < 0:
            continue
        mw = float(on_b.buses["max_mw"][k])
        outage = on_b.outages[on_b.buses["outage"][k]]["branches"][0]
        assert violations(mw * 1.01, bus, outage) > violations(mw, bus, outage)
        checked += 1
    assert checked >= 2
    with pytest.raises(ValueError):
        openflux.connection_capacity(network, outage_rating="d")


def test_a_network_travels_in_a_link(net):
    link = net.link()
    assert link.startswith("https://openflux.eu/engineer/grid#network=")
    assert openflux.load(link).to_dict() == net.to_dict()
    # The website adds where the buses are drawn.
    assert openflux.load(link + "&at=1_2_-3_4").to_dict() == net.to_dict()
    assert len(openflux.load("example:ieee118").link()) < 10_000


def test_a_link_of_the_website_is_read():
    guide = Path(__file__).parents[3] / "content/learn/guides/chapters/three-bus-load-flow.md"
    if not guide.exists():
        pytest.skip("only in the repository")
    path = guide.read_text(encoding="utf-8").split('href="/engineer/grid#')[1].split('"')[0]
    net = openflux.load("https://openflux.eu/engineer/grid#" + path)
    assert openflux.solve(net).buses["vm_pu"].round(5).tolist() == [1.04, 1.02, 0.99549]


def test_a_link_that_cannot_be_read_says_why(net):
    link = net.link()
    with pytest.raises(ValueError, match="no network in this link"):
        openflux.load("https://openflux.eu/engineer/grid?case=pglib_case14_ieee")
    for bad in (link[:-20], link.split("=")[0] + "=", link.split("=")[0] + "=AAAA", link.split("=")[0] + "=%%"):
        with pytest.raises(ValueError, match="cannot be read|not complete"):
            openflux.load(bad)
    bomb = zlib.compressobj(9, zlib.DEFLATED, -15)
    packed = base64.urlsafe_b64encode(bomb.compress(b" " * 5_000_000) + bomb.flush()).decode()
    with pytest.raises(ValueError, match="too large"):
        openflux.load("https://openflux.eu/engineer/grid#network=" + packed)


def test_tables_count_from_0_like_the_outages():
    network = openflux.load("example:ieee14")
    result = openflux.solve(network)
    for table in (result.branches, result.generators):
        assert table["index"].tolist() == list(range(len(table["index"])))
    assert result.branches["index"] is result.branches["index"]
    # The document is that of the command line.
    assert result.document["branches"][0]["index"] == 1
    k = int(result.branches["index"][6])
    out = openflux.solve_outages(network, [k], outputs=["p_from_mw"])
    assert out.p_from_mw[0, k] == 0


def test_a_failed_power_flow_with_reactive_limits_names_them():
    document = openflux.load("example:ieee14").to_dict()
    document["loads"].append({"bus": 14, "p_mw": 0, "q_mvar": 21.5, "in_service": True})
    network = openflux.Network.from_dict(document)
    result = openflux.solve(network, enforce_q_limits=True)
    assert result.status == "diverged" and openflux.solve(network).converged
    assert result.document["error"]["details"]["converges_without_reactive_limits"]
    assert "reactive limits" in str(result) and "openflux.balance" not in str(result)
    with pytest.raises(openflux.NotConvergedError, match="enforce_q_limits=False it converges"):
        result.summary
    # All generators beyond their limits: another status, the same advice.
    for load in document["loads"]:
        load["q_mvar"] *= 3
    result = openflux.solve(openflux.Network.from_dict(document), enforce_q_limits=True)
    assert result.status == "reactive_limits_infeasible" and "enforce_q_limits=False" in str(result)


def test_the_slack_bus_can_be_at_its_reactive_limit():
    document = openflux.load("example:ieee14").to_dict()
    document["loads"].append({"bus": 14, "p_mw": 0, "q_mvar": 21, "in_service": True})
    result = openflux.solve(openflux.Network.from_dict(document), enforce_q_limits=True)
    (notice,) = [n["message"] for n in result.document["notices"] if n["code"] == "slack_at_reactive_limit"]
    assert "slack bus 1 is at its upper reactive limit" in notice and "1 other bus still controls" in notice
    assert result.buses["kind"][0] == "slack" and result.buses["vm_pu"][0] < 0.999
    assert result.generators["q_mvar"][0] == pytest.approx(10, abs=1e-5)


def test_a_failed_power_flow_says_if_the_generation_is_far_off():
    network = openflux.load("example:epri39")
    result = openflux.solve(network)
    assert not result.converged and "openflux.balance(network)" in str(result)
    with pytest.raises(openflux.NotConvergedError, match="for a load of 6254 MW"):
        result.summary
    assert openflux.solve(openflux.balance(network)).converged
    # Not where the slack bus is the only source.
    feeder = {
        "format": "openflux.network", "version": 0, "base_mva": 1,
        "buses": [{"id": 1, "kind": "slack", "base_kv": 10}, {"id": 2, "kind": "pq", "base_kv": 10}],
        "branches": [{"from": 1, "to": 2, "r_pu": 1, "x_pu": 1}],
        "generators": [{"bus": 1, "p_mw": 0}], "loads": [{"bus": 2, "p_mw": 5}],
    }  # fmt: skip
    failed = openflux.solve(openflux.Network.from_dict(feeder))
    assert not failed.converged and "balance" not in str(failed)


def test_loads_can_depend_on_the_voltage():
    feeder = {
        "format": "openflux.network", "version": 0, "base_mva": 100,
        "buses": [{"id": 1, "kind": "slack", "base_kv": 10}, {"id": 2, "kind": "pq", "base_kv": 10}],
        "branches": [{"from": 1, "to": 2, "r_pu": 0, "x_pu": 0.1}],
        "generators": [{"bus": 1, "p_mw": 0}],
        "loads": [{"bus": 2, "p_mw": 100, "const_z_p_percent": 100}],
    }  # fmt: skip
    network = openflux.Network.from_dict(feeder)
    result = openflux.solve(network, tolerance_pu=1e-12)
    exact = 1 / abs(1 + 0.1j)
    assert result.buses["vm_pu"][1] == pytest.approx(exact, abs=1e-12)
    assert result.summary["load_mw"] == pytest.approx(100 * exact**2)
    assert openflux.Network.from_dict(network.to_dict()).to_dict() == network.to_dict()


def test_tables_become_data_frames(net):
    pytest.importorskip("pandas")
    result = openflux.solve(net)
    assert result.buses.to_pandas().vm_pu.loc[20] == result.buses["vm_pu"][1]
    assert result.branches.to_pandas().index.tolist() == [0]
    assert "vm_pu" in repr(result.buses) and "2 rows" in repr(result.buses)
    assert "<table" in result.buses._repr_html_() and "slack" in str(result.buses)
    again = pickle.loads(pickle.dumps(result.buses))
    assert type(again) is openflux.Table and list(again) == list(result.buses)
    ieee = openflux.load("example:ieee14")
    assert len(openflux.screen(ieee).outages.to_pandas()) == 20
    assert openflux.connection_capacity(ieee).buses.to_pandas().index.tolist() == list(range(1, 15))
    steps = openflux.solve_profile(ieee, {"load": [0.5, 1.0]}).steps.to_pandas()
    assert steps.load_mw.tolist() == pytest.approx([129.5, 259.0])


def test_a_pv_curve_is_a_data_frame(net):
    pytest.importorskip("pandas")
    limit = openflux.maximum_loading(net)
    curve = limit.to_pandas()
    assert curve.columns.tolist() == [10, 20] and curve.index.name == "load_mw"
    np.testing.assert_array_equal(curve[limit.critical_bus], limit.curve_vm_pu[:, 1])


def test_a_network_has_tables(net):
    assert net.buses["id"].tolist() == [10, 20] and net.loads["p_mw"].tolist() == [50.0]
    assert np.isnan(net.branches["rate_a_mva"]).all()  # there is no rating
    assert len(net.shunts["b_mvar"]) == 0
    doubled = openflux.solve_scenarios(net, load_p_mw=np.outer([1, 2], net.loads["p_mw"]))
    np.testing.assert_allclose(doubled.vm_pu[0], openflux.solve(net).buses["vm_pu"], atol=1e-9)
    assert "vm_pu" in dir(doubled)
    named = [{**DOCUMENT["buses"][0], "name": "North"}, DOCUMENT["buses"][1]]
    assert openflux.Network.from_dict({**DOCUMENT, "buses": named}).buses["name"].tolist() == ["North", ""]


def test_branches_are_found_by_their_buses():
    net = openflux.load("example:ieee118")
    assert net.branches_between(69, 77) == net.branches_between(77, 69) == [118]
    assert net.branches_between(49, 54) == [74, 75] and net.branches_between(1, 118) == []
    with pytest.raises(ValueError, match="no bus 999"):
        net.branches_between(1, 999)
    with pytest.raises(ValueError, match="branches_between"):
        openflux.screen(net, ["69-77"])


def test_printed_studies_show_the_main_values():
    net = openflux.load("example:ieee118")
    lines = str(openflux.screen(net)).splitlines()
    assert lines[:3] == [
        "pglib_opf_case118_ieee: 186 outages, 131 secure",
        "49 with new violations, 1 with lost load, 4 with missing generation, 1 without solution",
        "  branch 103: not_converged",
    ]
    assert len(lines) == 7
    named = str(openflux.screen(net, [{"name": "Unit 2 and a line", "branches": [6], "generators": [1]}]))
    assert "Unit 2 and a line: at most" in named
    limit = openflux.maximum_loading(net)
    assert f"{limit.summary['max_load_mw']:.1f} MW" in str(limit) and "critical bus 38" in str(limit)
    assert "not_converged" in str(openflux.screen(with_load(5000))) or "diverged" in str(openflux.screen(with_load(5000)))


def test_a_series_is_a_profile():
    pd = pytest.importorskip("pandas")
    net = openflux.load("example:ieee14")
    series = pd.Series([0.5, 1.0], name="load")
    assert openflux.solve_profile(net, series).document == openflux.solve_profile(net, series.to_frame()).document
    with pytest.raises(ValueError, match="needs the name"):
        openflux.solve_profile(net, pd.Series([0.5, 1.0]))


def test_an_unknown_bus_is_named():
    with pytest.raises(ValueError, match="^load 1 refers to unknown bus 99$"):
        openflux.Network.from_dict({**DOCUMENT, "loads": [{"bus": 99, "p_mw": 1}]})


def test_a_failed_solve_can_be_diagnosed():
    net = openflux.load("example:ieee14")
    assert openflux.diagnose(net)["findings"] == []
    document = net.to_dict()
    document["loads"][3]["p_mw"] *= 1000
    broken = openflux.Network.from_dict(document)
    with pytest.raises(openflux.NotConvergedError, match="openflux.diagnose"):
        openflux.solve(broken).buses
    answer = openflux.diagnose(broken)
    assert 0 < answer["loading_factor"] < 1
    assert [(f["code"], f["buses"]) for f in answer["findings"] if f["certainty"] == "suspected"] == [("large_load", [5])]


def test_the_start_of_a_diagnosis_can_be_used():
    document = openflux.load("example:ieee14").to_dict()
    for k, bus in enumerate(document["buses"]):
        bus |= {"vm_pu": 0.5, "va_deg": 97.0 * k}
    net = openflux.Network.from_dict(document)
    assert not openflux.solve(net).converged
    for bus, voltage in zip(document["buses"], openflux.diagnose(net)["start"], strict=True):
        bus |= voltage
    assert openflux.solve(openflux.Network.from_dict(document)).iterations == 0


def test_the_main_functions_are_methods_too():
    net = openflux.load("example:ieee14")
    assert net.solve().document == openflux.solve(net).document
    assert net.solve("dc").document == openflux.solve(net, "dc").document
    assert net.solve(max_iterations=1).status == "not_converged"
    assert net.diagnose(flat_start=True) == openflux.diagnose(net, flat_start=True)
    assert net.screen("generators").document == openflux.screen(net, "generators").document
    assert net.screen(pairs=True).summary["outages"] == 190
    options = {"buses": [4], "outages": "branches"}
    assert net.connection_capacity("load", **options).document == openflux.connection_capacity(net, "load", **options).document
    assert net.maximum_loading("load_only").document == openflux.maximum_loading(net, "load_only").document
    with pytest.raises(TypeError, match="tolerance"):
        net.solve(tolerance=1e-6)


def test_a_warning_points_at_the_line_that_asked(net):
    for study in (lambda: net.screen(), lambda: openflux.screen(net)):
        with pytest.warns(UserWarning, match="rating") as found:
            study()
        assert [w.filename for w in found] == [__file__]
    for read in (openflux.load, openflux.Network.from_file):
        with pytest.warns(UserWarning, match="three-winding") as found:
            read(RAW_FILES / "three_winding_mag_test.raw")
        assert {w.filename for w in found} == {__file__}


def test_errors_say_what_to_write_instead(monkeypatch: pytest.MonkeyPatch) -> None:
    ieee = openflux.load("example:ieee14")
    for name, example in (("ieee14", "ieee14"), ("case14", "ieee14"), ("case118.m", "ieee118"), ("case39", "epri39")):
        with pytest.raises(FileNotFoundError, match=f'{name}.*load."example:{example}"'):
            openflux.load(name)
    with pytest.raises(FileNotFoundError, match="openflux.eu/engineer/networks"):
        openflux.load("case57")
    with pytest.raises(FileNotFoundError) as plain:
        openflux.load("grid2030.raw")
    assert "example" not in str(plain.value)

    result = openflux.solve(ieee)
    with pytest.raises(KeyError, match="no column 'vm' .did you mean 'vm_pu'.*id, kind, vm_pu"):
        result.buses["vm"]
    assert "vm" not in result.buses and result.buses.get("vm") is None
    for thing, name, instead in (
        (ieee, "lines", ".branches"),
        (ieee, "runpp", ".solve()"),
        (result, "vm_pu", '.buses["vm_pu"]'),
        (result, "loading_percent", '.branches["loading_percent"]'),
        (result, "losses_mw", '.summary["branch_losses_mw"]'),
    ):
        with pytest.raises(AttributeError) as error:
            getattr(thing, name)
        assert str(error.value).endswith(f"use {instead}")
        # What it says does work.
        eval(f"thing{instead}", {"thing": thing})
    with pytest.raises(AttributeError, match="has no attribute 'nonsense'$"):
        ieee.nonsense  # noqa: B018
    assert not hasattr(result, "_ipython_canary_method_should_not_exist_")

    monkeypatch.setitem(sys.modules, "pandas", None)
    with pytest.raises(ModuleNotFoundError, match="pip install pandas"):
        result.buses.to_pandas()
    assert str(result.buses) == repr(result.buses)
