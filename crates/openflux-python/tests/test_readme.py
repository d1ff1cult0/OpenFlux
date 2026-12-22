"""The examples of the README and the notebook, each run in order in one namespace."""

import json
import re
import urllib.error
from importlib.util import find_spec
from pathlib import Path

import pytest

README = Path(__file__).parents[1] / "README.md"
CASES = Path(__file__).parents[3] / "validation" / "cases" / "pglib"


def test_examples_run(tmp_path, monkeypatch):
    pytest.importorskip("numpy")
    text = README.read_text(encoding="utf-8")
    blocks = re.findall(r"^```python\n(.*?)^```", text, re.M | re.S)
    assert len(blocks) >= 5
    (tmp_path / "case118.m").write_bytes((CASES / "pglib_opf_case118_ieee.m").read_bytes())
    monkeypatch.chdir(tmp_path)
    names: dict = {}
    for block in blocks:
        if "pandapower" in block:
            networks = pytest.importorskip("pandapower.networks")
            names["net"] = networks.case14()
        if "openflux.pypsa" in block:
            if find_spec("pypsa") is None:
                continue
            import test_pypsa

            names["n"] = test_pypsa.build()
        if "matplotlib" in block:
            matplotlib = pytest.importorskip("matplotlib")
            matplotlib.use("Agg")
        exec(compile(block, str(README), "exec"), names)
    assert names["year"].converged.all()
    assert names["n1"].summary["outages"] == 186


def run_notebook(name, monkeypatch, cwd=None):
    matplotlib = pytest.importorskip("matplotlib")
    matplotlib.use("Agg")
    folder = Path(__file__).parents[3] / "examples"
    monkeypatch.chdir(cwd or folder)
    notebook = json.loads((folder / name).read_text(encoding="utf-8"))
    names: dict = {}
    for cell in notebook["cells"]:
        if cell["cell_type"] == "code":
            exec(compile("".join(cell["source"]), cell["id"], "exec"), names)
    return names


def test_tour_runs(monkeypatch):
    pytest.importorskip("pandas")
    names = run_notebook("python-tour.ipynb", monkeypatch)
    assert names["n2"].summary["outages"] == 17205
    assert names["year"].converged.all()


def test_linear_factors_runs(monkeypatch):
    names = run_notebook("linear-factors.ipynb", monkeypatch)
    # The numbers its text mentions.
    assert (names["dangerous"].sum(), len(names["worst"])) == (29, 6)
    assert names["np"].median(names["error"]) < 0.01


def test_simbench_year_runs(monkeypatch):
    pytest.importorskip("simbench")  # 90 MB, so not in CI
    names = run_notebook("simbench-year.ipynb", monkeypatch)
    assert names["year"].converged.all()
    assert names["difference"] < 1e-7


def test_feeder_reconfiguration_runs(monkeypatch, tmp_path):
    try:
        names = run_notebook("feeder-reconfiguration.ipynb", monkeypatch, tmp_path)
    except urllib.error.URLError as error:
        pytest.skip(f"the network could not be downloaded: {error}")
    assert len(names["trees"]) == 50_751
    best = names["trees"][names["best"]]
    assert [k + 1 for k in best] == [7, 9, 14, 32, 37]
    assert names["losses"][names["best"]] == pytest.approx(139.55, abs=0.005)
