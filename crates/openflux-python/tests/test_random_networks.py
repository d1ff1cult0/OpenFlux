"""Random synthetic networks: against the equations, against PYPOWER and through the file formats.

The networks are made up, with a fixed seed each. They have what the test cases rarely
combine: several islands, parallel branches, phase shifters, buses with several
generators, elements out of service, bus numbers without order and small and large bases.
"""

import numpy as np
import openflux
import pytest
from openflux.matrices import lodf, ptdf

SEEDS = range(25)

# The writers say what a format cannot hold; none of it changes a solution.
pytestmark = pytest.mark.filterwarnings("ignore::UserWarning", "ignore::PendingDeprecationWarning")


def network(seed):
    """An openflux.network document with 2 to 40 buses, and a second island in some."""
    rng = np.random.default_rng(seed)
    size, base = int(rng.integers(2, 41)), float(rng.choice([0.1, 1, 100, 1e4]))
    ids = [int(i) for i in rng.choice(np.arange(1, 20 * size), size, replace=False)]
    z = 10 ** rng.uniform(-2, -1)
    unit = 0.03 / z / size * base  # A plausible load for these impedances.
    first = size if size < 6 or rng.random() < 0.7 else size // 2
    kind = ["pq" if rng.random() < 0.75 else "pv" for _ in ids]
    kind[int(rng.integers(first))] = "slack"
    if first < size:
        kind[int(rng.integers(first, size))] = "slack"

    branches = []

    def connect(a, b):
        x = z * rng.uniform(0.3, 3)
        branch = {"from": ids[a], "to": ids[b], "r_pu": x * rng.choice([0, 0.1, 0.8]), "x_pu": x}
        if rng.random() < 0.3:
            branch |= {"tap_ratio": rng.uniform(0.95, 1.05), "phase_shift_deg": rng.uniform(-3, 3)}
        else:
            branch["b_pu"] = z * rng.uniform(0, 0.3)
        if rng.random() < 0.5:
            branch["rate_a_mva"] = 3 * unit
        branches.append(branch)

    for k in range(size):
        lowest = 0 if k < first else first
        if k > lowest:
            connect(k, int(rng.integers(max(lowest, k - 4), k)))
            if rng.random() < 0.5:  # Closes a loop, or lies beside another branch.
                connect(int(rng.integers(lowest, k)), k)
                branches[-1]["in_service"] = bool(rng.random() < 0.8)

    generators, loads, shunts = [], [], []
    for bus, role in zip(ids, kind, strict=True):
        setpoint = rng.uniform(0.98, 1.04)
        for k in range(0 if role == "pq" else int(rng.integers(1, 4))):
            unit_q = {"q_min_mvar": -rng.uniform(1, 5) * unit, "q_max_mvar": rng.uniform(1, 5) * unit}
            machine = {"bus": bus, "p_mw": rng.uniform(0, 2) * unit, "vm_setpoint_pu": setpoint} | unit_q
            generators.append(machine | {"in_service": bool(k == 0 or rng.random() < 0.7)})
        for _ in range(int(rng.integers(0, 3))):
            loads.append({"bus": bus, "p_mw": rng.uniform(-0.2, 1) * unit, "q_mvar": rng.uniform(-0.1, 0.4) * unit})
        if rng.random() < 0.2:
            shunts.append({"bus": bus, "g_mw": rng.uniform(0, 0.1) * unit, "b_mvar": rng.uniform(-1, 1) * unit})
    buses = [{"id": i, "kind": k, "base_kv": float(rng.choice([10, 110]))} for i, k in zip(ids, kind, strict=True)]
    document = {"format": "openflux.network", "version": 0, "base_mva": base, "buses": buses}
    return document | {"branches": branches, "generators": generators, "loads": loads, "shunts": shunts}


@pytest.fixture(params=SEEDS)
def document(request):
    return network(request.param)


def solve(net, method="ac", **options):
    result = openflux.solve(net, method, tolerance_pu=1e-10, **({} if method == "dc" else options))
    assert result.converged, result.status
    return result


def assert_same(ours, theirs, base):
    for key in ("vm_pu", "va_deg"):
        np.testing.assert_allclose(ours.buses[key], theirs.buses[key], atol=1e-7)
    for table, keys in {
        "branches": ("p_from_mw", "q_from_mvar", "p_to_mw", "q_to_mvar"),
        "generators": ("p_mw", "q_mvar"),
    }.items():
        for key in keys:
            a, b = getattr(ours, table)[key], getattr(theirs, table)[key]
            np.testing.assert_allclose(a / base, b / base, atol=1e-7, err_msg=key)


def test_the_solution_satisfies_the_equations(document):
    """The power balance of every bus, computed from the document alone."""
    result, base = solve(openflux.Network.from_dict(document)), document["base_mva"]
    row = {bus["id"]: k for k, bus in enumerate(document["buses"])}
    v = result.buses["vm_pu"] * np.exp(1j * np.radians(result.buses["va_deg"]))
    power = np.zeros(len(v), complex)
    for k, b in enumerate(document["branches"]):
        if not b.get("in_service", True):
            continue
        f, t = row[b["from"]], row[b["to"]]
        ratio = b.get("tap_ratio", 1) * np.exp(1j * np.radians(b.get("phase_shift_deg", 0)))
        y, half = 1 / (b["r_pu"] + 1j * b["x_pu"]), 0.5j * b.get("b_pu", 0)
        inside = v[f] / ratio
        at_from = inside * np.conj((inside - v[t]) * y + inside * half)
        at_to = v[t] * np.conj((v[t] - inside) * y + v[t] * half)
        power[f], power[t] = power[f] + at_from, power[t] + at_to
        flows = result.branches
        assert at_from == pytest.approx((flows["p_from_mw"][k] + 1j * flows["q_from_mvar"][k]) / base, abs=1e-9)
        assert at_to == pytest.approx((flows["p_to_mw"][k] + 1j * flows["q_to_mvar"][k]) / base, abs=1e-9)
    for shunt in document["shunts"]:
        k = row[shunt["bus"]]
        power[k] += abs(v[k]) ** 2 * (shunt["g_mw"] - 1j * shunt["b_mvar"]) / base
    for load in document["loads"]:
        power[row[load["bus"]]] += (load["p_mw"] + 1j * load["q_mvar"]) / base
    for bus, p, q in zip(*(result.generators[key] for key in ("bus", "p_mw", "q_mvar")), strict=True):
        power[row[bus]] -= (p + 1j * q) / base
    assert abs(power).max() < 1e-8


@pytest.mark.parametrize("name", ["net.json", "net.m", "net.raw"])
def test_a_file_keeps_the_solution(document, name, tmp_path):
    net = openflux.Network.from_dict(document)
    net.save(tmp_path / name)
    again = openflux.load(tmp_path / name)
    assert [b["id"] for b in again.to_dict()["buses"]] == [b["id"] for b in document["buses"]]
    if name == "net.raw":  # Sorts the elements in sections of its own.
        ours, theirs = solve(net).buses, solve(again).buses
        np.testing.assert_allclose(ours["vm_pu"], theirs["vm_pu"], atol=1e-7)
        np.testing.assert_allclose(ours["va_deg"], theirs["va_deg"], atol=1e-6)
    else:
        assert_same(solve(net), solve(again), document["base_mva"])


def pypower_case(document):
    row = {bus["id"]: k for k, bus in enumerate(document["buses"])}
    bus = np.array(
        [[k, {"pq": 1, "pv": 2, "slack": 3}[b["kind"]], 0, 0, 0, 0, 1, 1, 0, 1, 1, 2, 0]
         for k, b in enumerate(document["buses"])], float
    )  # fmt: skip
    for table, column, keys in (("loads", 2, ("p_mw", "q_mvar")), ("shunts", 4, ("g_mw", "b_mvar"))):
        for element in document[table]:
            bus[row[element["bus"]], column : column + 2] += [element[key] for key in keys]
    gen = [
        [row[g["bus"]], g["p_mw"], 0, g["q_max_mvar"], g["q_min_mvar"], g["vm_setpoint_pu"], 1, g["in_service"], 0, 0]
        + [0] * 11
        for g in document["generators"]
    ]
    branch = [
        [row[b["from"]], row[b["to"]], b["r_pu"], b["x_pu"], b.get("b_pu", 0), 0, 0, 0]
        + [b.get("tap_ratio", 0), b.get("phase_shift_deg", 0), b.get("in_service", True), -360, 360]
        for b in document["branches"]
    ]
    return {
        "version": "2",
        "baseMVA": document["base_mva"],
        "bus": bus,
        "gen": np.array(gen, float),
        "branch": np.array(branch, float),
    }


def test_ac_and_dc_agree_with_pypower(document):
    api = pytest.importorskip("pypower.api")
    options = api.ppoption(VERBOSE=0, OUT_ALL=0, PF_TOL=1e-10)
    net, base = openflux.Network.from_dict(document), document["base_mva"]
    for method, run in (("ac", api.runpf), ("dc", api.rundcpf)):
        theirs, converged = run(pypower_case(document), options)
        assert converged
        ours = solve(net, method)
        np.testing.assert_allclose(ours.buses["vm_pu"], theirs["bus"][:, 7], atol=1e-8)
        np.testing.assert_allclose(ours.buses["va_deg"], theirs["bus"][:, 8], atol=1e-6)
        np.testing.assert_allclose(ours.branches["p_from_mw"] / base, theirs["branch"][:, 13] / base, atol=1e-7)
        np.testing.assert_allclose(ours.branches["q_from_mvar"] / base, theirs["branch"][:, 14] / base, atol=1e-7)


def test_factors_agree_with_dc_flows(document):
    net, base = openflux.Network.from_dict(document), document["base_mva"]
    before = solve(net, "dc").branches["p_from_mw"]
    for k in range(0, len(document["buses"]), 5):
        extra = {"bus": document["buses"][k]["id"], "p_mw": -base, "q_mvar": 0}
        after = solve(openflux.Network.from_dict(document | {"loads": [*document["loads"], extra]}), "dc")
        change = (after.branches["p_from_mw"] - before) / base
        np.testing.assert_allclose(ptdf(net)[:, k], change, atol=1e-7)
    table = lodf(net)
    for k, branch in enumerate(document["branches"]):
        if not branch.get("in_service", True) or np.isnan(table[:, k]).any() or abs(before[k]) < 1e-4 * base:
            continue
        without = [b | {"in_service": False} if b is branch else b for b in document["branches"]]
        after = solve(openflux.Network.from_dict(document | {"branches": without}), "dc").branches["p_from_mw"]
        np.testing.assert_allclose(before + table[:, k] * before[k], after, atol=1e-7 * base)


def test_outages_agree_with_single_power_flows(document):
    """The batch starts from the solution of the whole network, the single one from the case."""
    net, count = openflux.Network.from_dict(document), len(document["branches"])
    batch = openflux.solve_outages(net, [[k] for k in range(count)], outputs=["vm_pu"])
    for k, branch in enumerate(document["branches"]):
        without = [b | {"in_service": False} if b is branch else b for b in document["branches"]]
        single = openflux.solve(openflux.Network.from_dict(document | {"branches": without}))
        if single.converged and batch.converged[k]:
            np.testing.assert_allclose(batch.vm_pu[k], single.buses["vm_pu"], atol=1e-6)
