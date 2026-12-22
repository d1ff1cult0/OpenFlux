"""The examples of the README and the notebook, each run in order in one namespace."""

import json
import re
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


def test_notebook_runs(monkeypatch):
    matplotlib = pytest.importorskip("matplotlib")
    pytest.importorskip("pandas")
    matplotlib.use("Agg")
    folder = Path(__file__).parents[3] / "examples"
    monkeypatch.chdir(folder)
    notebook = json.loads((folder / "python-tour.ipynb").read_text(encoding="utf-8"))
    names: dict = {}
    for cell in notebook["cells"]:
        if cell["cell_type"] == "code":
            exec(compile("".join(cell["source"]), cell["id"], "exec"), names)
    assert names["n2"].summary["outages"] == 17205
    assert names["year"].converged.all()
