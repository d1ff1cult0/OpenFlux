"""The Python reference of the website is that of the source."""

import json
import subprocess
import sys
from pathlib import Path

import openflux
import openflux.matrices
import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "reference.py"
PAGE = Path(__file__).resolve().parents[3] / "web/src/app/engineer/python/reference.json"
pytestmark = pytest.mark.skipif(not PAGE.exists(), reason="needs the repository")


def test_reference_is_up_to_date():
    run = subprocess.run([sys.executable, str(SCRIPT), "--check"], capture_output=True, text=True)
    assert run.returncode == 0, run.stderr


def test_reference_is_complete_and_its_links_exist():
    modules = {m["id"]: m for m in json.loads(PAGE.read_text("utf-8"))}
    for module in (openflux, openflux.matrices):
        entries = modules[module.__name__]
        found = {e["name"] for e in entries["functions"] + entries["classes"]}
        assert found == set(module.__all__) - {"__version__", "matrices"}
        for entry in entries["functions"] + entries["classes"]:
            assert entry["doc"], entry["id"]

    ids, links = set(modules), []

    def walk(value):
        if isinstance(value, dict):
            ids.update([value["id"]] if "id" in value else [])
            links.extend([value["to"]] if "to" in value else [])
            value = value.values()
        elif not isinstance(value, list):
            return
        for item in value:
            walk(item)

    walk(list(modules.values()))
    assert len(links) > 30 and set(links) <= ids
