"""Guides whose code runs here: every block gives the output that the guide prints below it."""

import contextlib
import io
import re
import shutil
from pathlib import Path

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
    says(guide, f"A line at {shared:.0f} MW", f"5 % more load than planned", f"5 % higher than planned: {0.05 * names['net'].loads['p_mw'].sum():.0f} MW")
    five = [losses[bus] for bus in (12, 10, 69, 100, 89)]
    says(guide, f"the losses go from {min(five):.0f} to {max(five):.0f} MW")
    figure = (CHAPTERS.parent / "figures/slack-choice-118.svg").read_text(encoding="utf-8")
    assert f"from {losses[lowest]:.0f} MW (bus {lowest}) to {losses[highest]:.0f} MW (bus {highest})" in figure
    assert f"Shared over all plants they are {shared:.0f} MW" in figure
