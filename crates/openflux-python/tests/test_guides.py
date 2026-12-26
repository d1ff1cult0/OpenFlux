"""Guides whose code runs here: every block gives the output that the guide prints below it."""

import contextlib
import io
import math
import re
import shutil
from pathlib import Path

import openflux
import pytest

ROOT = Path(__file__).resolve().parents[3]
CHAPTERS = ROOT / "content/learn/guides/chapters"
BLOCK = re.compile(r"^```python\n(.*?)^```\n(?:\n```text\n(.*?)^```\n)?", re.M | re.S)
pytestmark = pytest.mark.skipif(not CHAPTERS.exists(), reason="needs the repository")


def run(guide, folder, monkeypatch):
    """The names that a guide defines, after its blocks have run in order in `folder`."""
    text = (CHAPTERS / f"{guide}.md").read_text(encoding="utf-8")
    for package in ("numpy", "scipy", "pandapower", "pypower", "matplotlib"):
        if re.search(rf"^(import|from) {package}\b", text, re.M):
            pytest.importorskip(package)
    if "matplotlib" in text:
        import matplotlib

        matplotlib.use("Agg")
    for url in re.findall(r"^curl -O (\S+)$", text, re.M):
        name = url.rsplit("/", 1)[1]
        stored = ROOT / "examples" / name
        if name.startswith("pglib_case"):
            stored = ROOT / "validation/cases/pglib" / name.replace("pglib_case", "pglib_opf_case")
        shutil.copy(stored, folder / name)
    monkeypatch.chdir(folder)
    names: dict = {}
    for block in BLOCK.finditer(text):
        code, expected = block.groups()
        printed = io.StringIO()
        line = text[: block.start()].count("\n") + 1
        with contextlib.redirect_stdout(printed):
            exec(compile("\n" * line + code, f"{guide}.md", "exec"), names)
        shown = "".join(f"{row.rstrip()}\n" for row in printed.getvalue().splitlines())
        assert shown == (expected or ""), f"{guide}.md, line {line}"
    return names


def says(guide, *phrases):
    """The guide has these phrases in its running text, figures included."""
    text = " ".join((CHAPTERS / f"{guide}.md").read_text(encoding="utf-8").split())
    for phrase in phrases:
        assert phrase in text, f"{guide}.md does not say: {phrase}"


def test_distributed_slack(tmp_path, monkeypatch):
    guide = "distributed-slack-python"
    names = run(guide, tmp_path, monkeypatch)
    losses = {bus: loss for bus, loss in names["losses"].items() if loss == loss}
    lowest, highest = min(losses, key=losses.get), max(losses, key=losses.get)
    shared = names["shared"].summary["branch_losses_mw"]
    says(guide, f"Losses for {len(losses)} choices of the slack bus, from {losses[lowest]:.0f} MW with bus {lowest} to {losses[highest]:.0f} MW with bus {highest}")
    says(guide, f"A line at {shared:.0f} MW", f"5 % higher than planned: {0.05 * names['net'].loads['p_mw'].sum():.0f} MW")
    five = [losses[bus] for bus in (12, 10, 69, 100, 89)]
    says(guide, f"the losses go from {min(five):.0f} to {max(five):.0f} MW")
    figure = (CHAPTERS.parent / "figures/slack-choice-118.svg").read_text(encoding="utf-8")
    assert f"from {losses[lowest]:.0f} MW (bus {lowest}) to {losses[highest]:.0f} MW (bus {highest})" in figure
    assert f"Shared over all plants they are {shared:.0f} MW" in figure


def test_distributed_generation(tmp_path, monkeypatch):
    guide = "distributed-generation-33-bus"
    names = run(guide, tmp_path, monkeypatch)
    sizes, losses, six, before = names["sizes"], names["losses"], names["six"], names["before"]
    size = sizes[six.argmin()]
    says(guide, f"One unit of {size:.2f} MW at bus 6 halves the losses, nearly: {100 * (1 - six.min() / before):.1f} % less")
    says(guide, f"from {names['result'].summary['vm_min_pu']:.3f} to {names['lowest'][names['places'] == 6][0][six.argmin()]:.3f} pu")
    says(guide, f"misses the best size by {size - 2.4908:.2f} MW")
    says(guide, f"| {before:.2f} kW | {size:.2f} MW at bus 6 | {six.min():.2f} kW | {100 * (1 - six.min() / before):.1f} % |")
    i, k = divmod(int(names["other"].argmin()), len(sizes))
    start, end = names["other_before"], names["other"][i, k]
    says(guide, f"| {start:.2f} kW | {sizes[k]:.2f} MW at bus {names['places'][i]} | {end:.2f} kW | {100 * (1 - end / start):.1f} % |")

    lowest = {factor: names["try_all"](names["feeder"], math.tan(math.acos(factor)))[0].min() for factor in (0.95, 0.85)}
    gain = six.min() - lowest[0.85]
    says(guide, f"At 0.85 the losses are {100 * gain / six.min():.0f} % lower")
    assert (six.min() - lowest[0.95]) / gain == pytest.approx(0.75, abs=0.02)
    says(guide, "three quarters of that gain is there at 0.95")

    figure = (CHAPTERS.parent / "figures/dg-losses-33.svg").read_text(encoding="utf-8")
    for bus in (6, 30, 25, 18):
        row = losses[names["places"] == bus][0]
        assert f"{row.min():.0f} kW at bus {bus} with {sizes[row.argmin()]:.2f} MW" in figure


def test_distributed_generation_with_pypower(tmp_path):
    """The optimum of the guide at each power factor, solved by another program."""
    np = pytest.importorskip("numpy")
    api = pytest.importorskip("pypower.api")
    text = (CHAPTERS / "distributed-generation-33-bus.md").read_text(encoding="utf-8")
    found = re.findall(r"^power factor ([\d.]+): bus (\d+), ([\d.]+) MW .* losses +([\d.]+) kW$", text, re.M)
    assert len(found) == 5
    for factor, place, size, losses in found:
        case = openflux.load(ROOT / "examples/case33bw.m").to_dict()
        mvar = float(size) * math.tan(math.acos(float(factor)))
        case["loads"].append({"bus": int(place), "p_mw": -float(size), "q_mvar": -mvar, "in_service": True})
        demand = {bus["id"]: 0j for bus in case["buses"]}
        for load in case["loads"]:
            demand[load["bus"]] += complex(load["p_mw"], load["q_mvar"])
        slack = next(bus["id"] for bus in case["buses"] if bus["kind"] == "slack")
        buses = [[i, 3 if i == slack else 1, s.real, s.imag, 0, 0, 1, 1, 0, 12.66, 1, 1.1, 0.9] for i, s in demand.items()]
        branches = [
            [b["from"], b["to"], b["r_pu"], b["x_pu"], 0, 0, 0, 0, 0, 0, int(b.get("in_service", True)), -360, 360]
            for b in case["branches"]
        ]
        units = [[slack, 0, 0, 99, -99, 1, case["base_mva"], 1, 99, -99] + [0] * 11]
        tables = {"bus": np.array(buses, float), "gen": np.array(units, float), "branch": np.array(branches, float)}
        solved, success = api.runpf(
            {"version": "2", "baseMVA": case["base_mva"], **tables}, api.ppoption(VERBOSE=0, OUT_ALL=0, PF_TOL=1e-10)
        )
        assert success
        result = openflux.solve(openflux.Network.from_dict(case))
        lost = solved["branch"][:, 13].sum() + solved["branch"][:, 15].sum()
        assert abs(solved["bus"][:, 7] - result.buses["vm_pu"]).max() < 1e-8
        assert lost == pytest.approx(result.summary["branch_losses_mw"], abs=1e-7)
        assert f"{1000 * lost:.2f}" == losses


def test_transformer_taps(tmp_path, monkeypatch):
    guide = "transformer-tap-y-bus"
    names = run(guide, tmp_path, monkeypatch)
    np = names["np"]
    says(guide, f"has {sum(b['tap_ratio'] != 1 for b in names['branches'])} transformers with a ratio other than 1")
    says(guide, f"a real phase shifter of {names['shifter']['phase_shift_deg']}° between buses {names['shifter']['from']} and {names['shifter']['to']}")
    mistakes, stamp, solve, y_bus = (names[key] for key in ("mistakes", "stamp", "newton_raphson", "y_bus"))
    assert len(mistakes) == 7
    failed = [name for name, wrong in mistakes.items() if not all(names["test"](wrong))]
    without_shift = [name for name in failed if all(names["test"](mistakes[name], 0.95))]
    assert (len(failed), len(without_shift)) == (6, 3)

    left_out = mistakes["shift left out"]
    W = solve(y_bus(left_out))
    flow = names["into_shifter"](W, left_out) - names["into_shifter"](names["V"], stamp)
    says(guide, f"by more than {abs(abs(W) - abs(names['V'])).max():.3f} pu, but the flow by {abs(flow):.0f} MW")
    upside_down = solve(y_bus(mistakes["ratio upside down"]))
    says(guide, f"off by up to {abs(abs(upside_down) - abs(names['V'])).max():.2f} pu")

    # The same functions on the 57-bus network.
    blocks = [block[1] for block in BLOCK.finditer((CHAPTERS / f"{guide}.md").read_text(encoding="utf-8"))]
    small = {"np": np, "stamp": stamp}
    code = next(b for b in blocks if "def y_bus" in b).replace("pglib_case300_ieee.m", "example.m")
    shutil.copy(ROOT / "validation/cases/pglib/pglib_opf_case57_ieee.m", tmp_path / "example.m")
    exec(code + next(b for b in blocks if "def newton_raphson" in b), small)
    V, W = (small["newton_raphson"](small["y_bus"](s)) for s in (stamp, mistakes["no square in Yff"]))
    says(guide, f"does converge, with voltages up to {abs(abs(V) - abs(W)).max():.3f} pu wrong")


def test_transformer_nameplate_with_pandapower():
    """The ratio and the impedance that the guide calculates by hand."""
    pp = pytest.importorskip("pandapower")
    text = (CHAPTERS / "transformer-tap-y-bus.md").read_text(encoding="utf-8")
    t, r, x = map(float, re.search(r"^t = ([\d.]+) at .* z = ([\d.]+) \+ j([\d.]+) pu", text, re.M).groups())
    net = pp.create_empty_network(sn_mva=100)
    high, low = pp.create_bus(net, 110), pp.create_bus(net, 20)
    pp.create_ext_grid(net, high)
    pp.create_load(net, low, 30, 10)
    pp.create_transformer_from_parameters(
        net, high, low, sn_mva=40, vn_hv_kv=115, vn_lv_kv=21, vkr_percent=0.5, vk_percent=100 * math.hypot(0.005, 0.10),
        pfe_kw=0, i0_percent=0, tap_side="hv", tap_neutral=0, tap_pos=2, tap_step_percent=1.25, tap_changer_type="Ratio"
    )  # fmt: skip
    pp.runpp(net, trafo_model="pi", numba=False)
    result = openflux.solve(
        openflux.Network.from_dict(
            {
                "format": "openflux.network",
                "version": 0,
                "name": "transformer",
                "base_mva": 100.0,
                "buses": [{"id": 1, "kind": "slack", "base_kv": 110.0}, {"id": 2, "kind": "pq", "base_kv": 20.0}],
                "branches": [{"from": 1, "to": 2, "r_pu": r, "x_pu": x, "tap_ratio": t}],
                "generators": [{"bus": 1, "p_mw": 0.0, "vm_setpoint_pu": 1.0}],
                "loads": [{"bus": 2, "p_mw": 30.0, "q_mvar": 10.0}],
                "shunts": [],
            }
        )
    )
    assert result.buses["vm_pu"][1] == pytest.approx(net.res_bus.vm_pu[low], abs=1e-5)
