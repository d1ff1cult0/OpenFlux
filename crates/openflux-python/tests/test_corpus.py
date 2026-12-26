"""The validation corpus from Python.

Every case is compared with its references under the tolerances of
validation/corpus.json, and with the document the `openflux` command writes:
they must be identical. Needs a repository checkout; the comparison with the
command also needs `cargo build --release -p openflux-cli`, or OPENFLUX_CLI.
"""

import json
import os
import shutil
import subprocess
from pathlib import Path

import numpy as np
import openflux
import pytest

ROOT = Path(__file__).resolve().parents[3]
VALIDATION = ROOT / "validation"
if not (VALIDATION / "corpus.json").exists():
    pytest.skip("not in a repository checkout", allow_module_level=True)

CORPUS = json.loads((VALIDATION / "corpus.json").read_text())
CASES = CORPUS["cases"]
OPTIONS = {k: CORPUS["solver_options"][k] for k in ("tolerance_pu", "max_iterations")}
CLI = os.environ.get("OPENFLUX_CLI") or shutil.which(
    "openflux", path=str(ROOT / "target" / "release")
)

case = pytest.mark.parametrize("entry", CASES, ids=[c["id"] for c in CASES])


def reference(entry, subset=""):
    main = VALIDATION / entry["reference"]
    return json.loads((main.parent / subset / main.name).read_text())


def bus_totals(net, result, column):
    """Generator output per bus: the split within a bus is a convention."""
    row = {b["id"]: i for i, b in enumerate(net.to_dict()["buses"])}
    total = np.zeros(len(row))
    g = result.generators
    for bus, on, value in zip(g["bus"], g["in_service"], g[column], strict=True):
        total[row[int(bus)]] += value if on else 0.0
    return total


def angle_error(a, b):
    return np.abs((np.asarray(a) - np.asarray(b) + 180.0) % 360.0 - 180.0).max()


def error(a, b):
    return np.abs(np.asarray(a) - np.asarray(b)).max()


def compare(net, result, ref, tol, ac):
    assert result.converged == ref["converged"]
    if not ref["converged"]:
        return
    bus, branch = ref["bus"], ref["branch"]
    assert result.buses["id"].tolist() == bus["id"]
    # An isolated bus has no voltage: OpenFlux reports 0, PYPOWER repeats the case file.
    dead = np.asarray(result.buses["kind"]) == "isolated"
    bus = bus | {k: np.where(dead, 0.0, bus[k]) for k in ("vm_pu", "va_deg") if k in bus}
    assert angle_error(result.buses["va_deg"], bus["va_deg"]) <= tol["va_deg"]
    assert error(bus_totals(net, result, "p_mw"), bus["pg_mw"]) <= tol["p_mw"]
    assert error(result.branches["p_from_mw"], branch["pf_mw"]) <= tol["p_mw"]
    if ac:
        assert error(result.buses["vm_pu"], bus["vm_pu"]) <= tol["vm_pu"]
        assert error(bus_totals(net, result, "q_mvar"), bus["qg_mvar"]) <= tol["q_mvar"]
        assert error(result.branches["p_to_mw"], branch["pt_mw"]) <= tol["p_mw"]
        assert error(result.branches["q_from_mvar"], branch["qf_mvar"]) <= tol["q_mvar"]
        assert error(result.branches["q_to_mvar"], branch["qt_mvar"]) <= tol["q_mvar"]


@case
def test_power_flow_matches_the_references(entry):
    net = openflux.load(VALIDATION / entry["path"])
    ref, tol = reference(entry), CORPUS["tolerances"]
    compare(net, openflux.solve(net, "ac", **OPTIONS), ref["ac"], tol["ac"], ac=True)
    compare(net, openflux.solve(net, "dc"), ref["dc"], tol["dc"], ac=False)
    limited = openflux.solve(net, "ac", enforce_q_limits=True, **OPTIONS)
    expected = reference(entry, "qlim")["ac"]
    if limited.converged and not expected["converged"]:
        # MATPOWER's order of switching has no solution; the second way of OpenFlux may have
        # one, and says so (spec/power-flow.md, section 6a).
        assert "reactive_limits_released" in [n["code"] for n in limited.document["notices"]]
        machines = net.to_dict()["generators"]
        for q, g in zip(limited.generators["q_mvar"], machines, strict=True):
            low, high = g.get("q_min_mvar"), g.get("q_max_mvar")
            assert not g["in_service"] or (low is None or q >= low - 1e-5) and (high is None or q <= high + 1e-5)
    else:
        compare(net, limited, expected, tol["ac"], ac=True)


@case
@pytest.mark.parametrize("direction", ["load_and_generation", "load_only"])
def test_maximum_loading_matches_the_references(entry, direction):
    net = openflux.load(VALIDATION / entry["path"])
    ref, tol = reference(entry, "cpf")[direction], CORPUS["tolerances"]["cpf"]
    result = openflux.maximum_loading(net, direction, **OPTIONS)
    if ref["converged"] or entry["tier"] == "core":
        assert result.converged == ref["converged"]
    if ref["converged"]:
        assert abs(result.lambda_max - ref["lambda_max"]) <= tol["lambda"]
        assert error(result.nose.buses["vm_pu"], ref["bus"]["vm_pu"]) <= tol["vm_pu"]


@case
@pytest.mark.skipif(CLI is None, reason="the openflux command is not built")
def test_documents_equal_those_of_the_command(entry):
    path = VALIDATION / entry["path"]
    net = openflux.load(path)

    def command(*args):
        out = subprocess.run([CLI, *args], capture_output=True, text=True, check=False)
        return json.loads(out.stdout)

    assert net.to_dict() == command("convert", path)
    assert openflux.check(net) == command("check", path, "--format", "json")
    json_ = ("--format", "json")
    assert openflux.solve(net).document == command("solve", path, *json_)
    assert openflux.solve(net, "dc").document == command("solve", path, "--method", "dc", *json_)
