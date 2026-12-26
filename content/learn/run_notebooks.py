"""Runs notebooks of the guides as a reader does: packages from the internet, real downloads.

    python content/learn/run_notebooks.py                       # all in examples
    python content/learn/run_notebooks.py pypsa-n-1 psse-raw-to-pandapower

Each gets a virtual environment and a folder of its own, removed afterwards, and must print what the
notebook shows. The tests of the Python package run most guides at every change, but without the
internet; use this after a release, and for the guides in BY_HAND of test_guides.py. Times, and the
choice between equally cheap optima, may differ from what is printed. Only the standard library is needed.
"""

import difflib
import json
import subprocess
import sys
import tempfile
import venv
from pathlib import Path

FOLDER = Path(__file__).resolve().parents[2] / "examples"

# Runs inside the environment of one notebook.
INSIDE = r'''
import contextlib, io, json, os, shlex, subprocess, sys, warnings
os.environ["MPLBACKEND"] = "Agg"
warnings.simplefilter("ignore")
names, results = {"display": print, "__name__": "__main__"}, []
for cell in json.load(open(sys.argv[1], encoding="utf-8"))["cells"]:
    if cell["cell_type"] != "code":
        continue
    code = "".join(cell["source"])
    for line in code.splitlines() if code[0] in "%!" else []:
        words = shlex.split(line[1:])
        subprocess.run([sys.executable, "-m", *words] if words[0] == "pip" else words, check=True, stdout=sys.stderr)
    if code[0] in "%!":
        continue
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        exec(compile(code, "cell", "exec"), names)
    results.append(["".join("".join(o.get("text", "")) for o in cell["outputs"]), output.getvalue()])
json.dump(results, open(sys.argv[2], "w", encoding="utf-8"))
'''


def lines(text):
    return [line.rstrip() for line in text.strip().splitlines()]


def run(notebook):
    """What is wrong, as lines of text; none if all is as printed."""
    with tempfile.TemporaryDirectory(prefix="guide-") as folder:
        folder = Path(folder)
        venv.create(folder / "env", with_pip=True)
        python = folder / "env" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
        (folder / "work").mkdir()
        done = subprocess.run([python, "-c", INSIDE, notebook, folder / "results.json"], cwd=folder / "work", capture_output=True, text=True)
        if done.returncode:
            return done.stderr.strip().splitlines()[-12:]
        wrong = []
        for printed, now in json.loads((folder / "results.json").read_text(encoding="utf-8")):
            if printed:
                wrong += difflib.unified_diff(lines(printed), lines(now), "in the guide", "now", lineterm="", n=0)
        return wrong


def main():
    failed = 0
    every = {path.stem: path for path in sorted(FOLDER.rglob("*.ipynb"))}
    for path in [every[name] for name in sys.argv[1:]] or every.values():
        wrong = run(path)
        failed += bool(wrong)
        print(f"{path.stem}: {'as printed' if not wrong else 'DIFFERENT'}", *wrong, sep="\n    ", flush=True)
    raise SystemExit(failed > 0)


if __name__ == "__main__":
    main()
