"""The notebooks of the guides are those that their text gives."""

import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[3] / "content/learn/notebooks.py"


@pytest.mark.skipif(not SCRIPT.exists(), reason="needs the repository")
def test_notebooks_are_up_to_date():
    run = subprocess.run([sys.executable, str(SCRIPT), "--check"], capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
