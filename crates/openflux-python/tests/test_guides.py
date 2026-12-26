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
