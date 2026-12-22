"""The examples of the README, run in order in one namespace."""

import re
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
        if "matplotlib" in block:
            matplotlib = pytest.importorskip("matplotlib")
            matplotlib.use("Agg")
        exec(compile(block, str(README), "exec"), names)
    assert names["year"].converged.all()
    assert names["n1"].summary["outages"] == 186
