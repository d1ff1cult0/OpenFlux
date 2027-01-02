"""Guides whose code runs here: every block gives the output that the guide prints below it."""

import contextlib
import io
import logging
import math
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

import openflux
import pytest

ROOT = Path(__file__).resolve().parents[3]
CHAPTERS = ROOT / "content/learn/guides/chapters"
CLI = os.environ.get("OPENFLUX_CLI") or shutil.which("openflux", path=str(ROOT / "target/release"))
BLOCK = re.compile(r"^```(python|sh)\n(.*?)^```\n(?:\n```text\n(.*?)^```\n)?", re.M | re.S)
pytestmark = pytest.mark.skipif(not CHAPTERS.exists(), reason="needs the repository")

# Not run here. Run them with content/learn/run_notebooks.py after a change to the guide, or to what it uses.
BY_HAND = {
    # They download data that is not in the repository:
    "day-ahead-prices-python",  # a year of prices from openflux.eu
    "price-forecast-python",  # the same prices
    "dynamic-line-rating-python",  # a year of weather from Open-Meteo
    "ieee-common-data-format",  # files of the University of Washington
    "ieee-test-case-versions",  # the same files, and those of MATPOWER
    "pypsa-ac-power-flow",  # the German network of PyPSA, from its first block on
    "cgmes-python",  # a CGMES test configuration of ENTSO-E
    "pypsa-n-1",  # the same German network; the dispatch, and so the counts, depend on the version of the solver
    # Four minutes on six cores:
    "flexible-connection",
}
# Run up to the block that downloads the German network of PyPSA.
DOWNLOADS_LATER = {"draw-network-python": "scigrid_de", "line-rating-ka-mva": "scigrid_de"}
# Times and versions, and rounding errors in every guide, may differ from what is printed.
VARIES = {
    "fast-decoupled-python": r" +[\d.]+ ms",
    # From a random start it depends on the machine whether the solver gets anywhere.
    "ac-opf-python": r"\d+ of 20",
    "matpower-to-psse": r"OpenFlux [\d.]+",
    # Lines 53 and 74 are parallel and equal: each is the worst without the other.
    "n-1-every-hour": r"(?<=worst: )line (53 \(HV1 Line 54|74 \(HV1 Line 75)\)|(?<=, without )line (53 \(HV1 Line 54|74 \(HV1 Line 75)\)",
    "power-flow-dataset": r"in +[\d.]+ s",
}
# Lines of the output that may change places: two equal circuits have the same loading but for rounding.
ANY_ORDER = {"n-1-every-hour"}
ROUNDING = r"\d(\.\d+)?e-1\d"


def stored(name):
    """The file in the repository that a guide downloads under this name."""
    if name.startswith("pglib"):
        return ROOT / "validation/cases/pglib" / name.replace("pglib_case", "pglib_opf_case")
    return ROOT / ("crates/openflux-io/tests/data/powermodels" if name.endswith(".raw") else "examples") / name


def run(guide, folder, monkeypatch):
    """The names that a guide defines, after its blocks have run in order in `folder`."""
    text = (CHAPTERS / f"{guide}.md").read_text(encoding="utf-8")
    blocks = []
    for block in BLOCK.finditer(text):
        if guide in DOWNLOADS_LATER and DOWNLOADS_LATER[guide] in block[2]:
            break
        blocks.append((text[: block.start()].count("\n") + 1, *block.groups()))
    monkeypatch.chdir(folder)
    code = "\n".join(block[2] for block in blocks if block[1] == "python")
    for package in sorted(set(re.findall(r"^(?:import|from) (\w+)", code, re.M)) - sys.stdlib_module_names):
        pytest.importorskip(package)
    if "converter.matpower" in code:
        pytest.importorskip("matpowercaseframes")
    if "pypowsybl" in code:  # it keeps the folder in which it was imported, perhaps that of another guide
        from pypowsybl import network

        load, save = network.load, network.Network.save
        monkeypatch.setattr(network, "load", lambda file, *a, **k: load(os.path.abspath(file), *a, **k))
        monkeypatch.setattr(network.Network, "save", lambda self, file, *a, **k: save(self, os.path.abspath(file), *a, **k))
    if "matplotlib" in code:
        import matplotlib

        matplotlib.use("Agg")
    monkeypatch.setattr(urllib.request, "urlretrieve", lambda url, name: (shutil.copy(stored(name), name), None))
    monkeypatch.setattr(logging.root.manager, "disable", 0)  # some guides change it: this puts it back

    def comparable(output):
        rows = [row.rstrip() for row in re.sub(f"{VARIES.get(guide, ROUNDING)}|{ROUNDING}", "~", output).splitlines()]
        return sorted(rows) if guide in ANY_ORDER else rows

    names: dict = {}
    for line, language, code, expected in blocks:
        printed = io.StringIO()
        if language == "python":
            with contextlib.redirect_stdout(printed):
                exec(compile("\n" * line + code, f"{guide}.md", "exec"), names)
        for command in code.splitlines() if language == "sh" else ():
            if command.startswith("curl -O "):
                name = command.rsplit("/", 1)[1]
                shutil.copy(stored(name), name)
            elif command.startswith("openflux ") and CLI:
                done = subprocess.run([CLI, *command.split()[1:]], stdout=-1, stderr=-2, text=True, encoding="utf-8", check=True)
                printed.write(done.stdout)
            elif command.startswith("openflux "):
                expected = None
        assert comparable(printed.getvalue()) == comparable(expected or ""), f"{guide}.md, line {line}"
    return names


def says(guide, *phrases):
    """The guide has these phrases in its running text, figures included."""
    text = " ".join((CHAPTERS / f"{guide}.md").read_text(encoding="utf-8").split())
    for phrase in phrases:
        assert phrase in text, f"{guide}.md does not say: {phrase}"


def guides():
    """The guides with Python code or a command, except those that have a test of their own below."""
    own = ("distributed-slack-python", "distributed-generation-33-bus", "transformer-tap-y-bus", "reactive-limits-python", "unit-commitment-python", "ac-opf-python")
    names = [path.stem for path in sorted(CHAPTERS.glob("*.md")) if BLOCK.search(path.read_text(encoding="utf-8"))]
    return [name for name in names if name not in own and name not in BY_HAND]


def test_packages_are_installed_before_they_are_used():
    """In a notebook the cells run from top to bottom, in an environment that may have nothing yet."""
    late = []
    for path in sorted(CHAPTERS.glob("*.md")):
        blocks = BLOCK.findall(path.read_text(encoding="utf-8"))
        kinds = [kind for kind, code, _ in blocks if "pip install" in code or (kind == "python" and set(re.findall(r"^ *(?:import|from) (\w+)", code, re.M)) - sys.stdlib_module_names)]
        if "python" in kinds and kinds[0] == "python":
            late.append(path.stem)
    assert late == []


@pytest.mark.parametrize("guide", guides())
def test_guide(guide, tmp_path, monkeypatch):
    np = pytest.importorskip("numpy")
    with np.printoptions():  # some guides change them
        run(guide, tmp_path, monkeypatch)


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
    blocks = [block[2] for block in BLOCK.finditer((CHAPTERS / f"{guide}.md").read_text(encoding="utf-8"))]
    small = {"np": np, "stamp": stamp}
    code = next(b for b in blocks if "def y_bus" in b).replace("pglib_case300_ieee.m", "example.m")
    shutil.copy(ROOT / "validation/cases/pglib/pglib_opf_case57_ieee.m", tmp_path / "example.m")
    exec(code + next(b for b in blocks if "def newton_raphson" in b), small)
    V, W = (small["newton_raphson"](small["y_bus"](s)) for s in (stamp, mistakes["no square in Yff"]))
    says(guide, f"does converge, with voltages up to {abs(abs(V) - abs(W)).max():.3f} pu wrong")


def test_reactive_limits(tmp_path, monkeypatch):
    guide = "reactive-limits-python"
    names = run(guide, tmp_path, monkeypatch)
    solve, wrong_side = names["solve"], names["wrong_side"]

    def lowest(factor, back):
        network = names["grown"]("pglib_case118_ieee.m", factor)
        V, _ = solve(network, back=back)
        assert bool(wrong_side(network, V)) == (not back)
        return abs(V).min()

    held, released = lowest(1.5, False), lowest(1.5, True)
    says(guide, f"the lowest voltage comes out at {held:.3f} instead of {released:.3f} pu")
    says(guide, f"falls to {lowest(1.62, True):.2f} pu at 1.62 times the load", "the last solution is at 1.51")
    lowest(1.51, False)
    for factor, back in ((1.52, False), (1.63, True)):
        with pytest.raises(RuntimeError, match="no solution"):
            lowest(factor, back)
    free = openflux.solve(names["grown"]("pglib_case118_ieee.m", 1.5)).buses["vm_pu"].min()
    figure = (CHAPTERS.parent / "figures/reactive-limits-118.svg").read_text(encoding="utf-8")
    assert f"is {free:.3f} pu without limits, {released:.3f} pu with limits and {held:.3f} pu if no" in figure

    # PYPOWER solves its own case only if no generator is over a limit without them.
    api = names["api"]
    for case, over in ((api.case9, 0), (api.case14, 1), (api.case30, 0), (api.case57, 0), (api.case118, 1)):
        units = api.runpf(case(), api.ppoption(VERBOSE=0, OUT_ALL=0))[0]["gen"]
        assert ((units[:, 2] > units[:, 3] + 1e-6) | (units[:, 2] < units[:, 4] - 1e-6)).any() == over


def test_unit_commitment(tmp_path, monkeypatch):
    guide = "unit-commitment-python"
    names = run(guide, tmp_path, monkeypatch)
    np, g, load, least, wait, hot = (names[k] for k in ("np", "before", "load", "least", "wait", "hot"))
    figure = (CHAPTERS.parent / "figures/unit-commitment-10.svg").read_text(encoding="utf-8")
    filled = np.array([row.count('height="16" rx="2"') for row in figure.split("<text x=\"84\"")[1:]])
    assert (filled == names["schedule"].sum(axis=1)).all()
    says(guide, "proves that no other is cheaper by more than 20 cents")
    assert 0 < sum(names["check"](names["schedule"], load)[:2]) - names["result"].mip_dual_bound < 0.2

    # Separate plants for the numbers of plants per kind, and their starts.
    for count, text in ((2, "1,123,297"), (10, "5,598,110")):
        _, x = names["commit"](count * load, count=count)
        on, started, stopped = x[:3].round().astype(int)
        cost = 0.0
        for kind in range(10):
            states = [g[kind]] * count
            for t in range(24):
                states.sort()  # those that stopped last come just before those that run
                ready = [i for i, state in enumerate(states) if -state >= least[kind]][::-1][: started[kind, t]]
                leaving = [i for i, state in enumerate(states) if state >= least[kind]][::-1][: stopped[kind, t]]
                assert len(ready) == started[kind, t] and len(leaving) == stopped[kind, t]
                cost += sum(hot[kind] * (1 if -states[i] <= least[kind] + wait[kind] else 2) for i in ready)
                states = [
                    1 if i in ready else -1 if i in leaving else state + (1 if state > 0 else -1)
                    for i, state in enumerate(states)
                ]
                assert sum(state > 0 for state in states) == on[kind, t]
        cost += sum(fuel_of(names, on[:, t], count * load[t]) for t in range(24))
        assert f"{cost:,.0f}" == text, cost
        says(guide, text)


def test_ac_opf(tmp_path, monkeypatch):
    guide = "ac-opf-python"
    names = run(guide, tmp_path, monkeypatch)
    opf, result, case = names["opf"], names["result"], names["cases"]["case118_ieee"]
    bus, gen, branch, *costs = case
    row = list(bus[:, 0]).index(42)

    more = bus.copy()
    more[row, 2] += 1
    says(guide, f"needs {opf((more, gen, branch, *costs))['P'].sum() - result['P'].sum():.2f} MW more")
    free = branch.copy()
    free[:, 5] = 1e5
    says(guide, f"the highest price is {opf((bus, gen, free, *costs))['price'].max():.2f}")
    higher = bus.copy()
    higher[:, 11] = 1.10
    other = opf((higher, gen, branch, *costs))
    says(guide, f"costs {100 * (1 - other['cost'] / result['cost']):.1f} % less")
    says(guide, f"loses {other['P'].sum() - bus[:, 2].sum():.0f} MW instead of {result['P'].sum() - bus[:, 2].sum():.0f}")


def fuel_of(names, on, demand):
    """The cost of the fuel with `on` plants of each kind."""
    a, b, c, low, high, np = (names[k] for k in ("a", "b", "c", "low", "high", "np"))
    below, above = 0.0, 100.0
    for _ in range(60):
        price = (below + above) / 2
        P = np.clip((price - b) / (2 * c), low, high)
        below, above = (price, above) if on @ P < demand else (below, price)
    return on @ (a + b * P + c * P**2)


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
