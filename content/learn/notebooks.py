"""Makes a Jupyter notebook of every guide that asks for one, with the outputs of the guide.

    python content/learn/notebooks.py           # write the notebooks
    python content/learn/notebooks.py --check   # fail if one is out of date

A chapter in a ``course.json`` asks for one with ``"notebook": "examples/guides/<id>.ipynb"``. Its Python
blocks become code cells, a text block right after one its output, and the rest Markdown. Only the
standard library is needed. Edit the guide, not the notebook.
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FOLDER = "examples/guides/"
SITE = "https://openflux.eu"
REPOSITORY = "https://github.com/d1ff1cult0/OpenFlux"
RAW = "https://raw.githubusercontent.com/d1ff1cult0/OpenFlux/main"
COLAB = "https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main"

BLOCK = re.compile(r"^```(\w*)\n(.*?)^```\n", re.M | re.S)
TOOL = re.compile(r'^::(?:tool|interactive)\[(.*?)\]\{(.*)\}$', re.M)
FENCE = re.compile(r"^(:{3,})(\w+)(?:\[(.*?)\])?\n(.*?)^\1\n", re.M | re.S)


def lines(text):
    return text.splitlines(keepends=True)


def markdown(text, course, chapter):
    """Markdown of the guides as a notebook shows it: directives and links of the site replaced."""

    def tool(match):
        label, attributes = match.groups()
        href = re.search(r'href="([^"]+)"', attributes)
        if href:
            return f"[{label}]({SITE}{href[1]})"
        return f"*{label}* This figure is interactive [on the website]({SITE}/learn/{course}/{chapter})."

    def box(match):
        _, kind, title, body = match.groups()
        quoted = "\n".join(f"> {line}".rstrip() for line in body.strip().splitlines())
        return f"> **{title or kind.capitalize()}**\n>\n{quoted}\n"

    text = FENCE.sub(box, TOOL.sub(tool, text))
    text = re.sub(r'!\[(.*?)\]\(([\w.-]+)(?: "(.*?)")?\)', rf"![\1]({RAW}/content/learn/{course}/figures/\2)" + r"\n\n*\3*", text)
    return re.sub(r"\]\(/", f"]({SITE}/", text).strip()


def shell(text):
    """Commands of a shell block for a notebook. Only installing and downloading occur in guides with one."""
    cell = []
    for line in text.strip().splitlines():
        if line.startswith("pip install "):
            cell.append("%pip install -q " + line.removeprefix("pip install "))
        elif line.startswith("curl -O https://"):
            # Not urllib: the web server refuses its requests.
            cell.append("!curl -sSfO " + line.removeprefix("curl -O "))
        else:
            raise SystemExit(f"cannot turn this command into a cell: {line}")
    return "\n".join(cell)


def notebook(course, chapter, target):
    source = (ROOT / "content/learn" / course / "chapters" / f"{chapter}.md").read_text(encoding="utf-8")
    title, body = source.split("\n", 1)
    page = f"{SITE}/learn/{course}/{chapter}"
    intro = (
        f"{title}\n\n[![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)]({COLAB}/{target})\n\n"
        f"This notebook is the guide [{title.removeprefix('# ')}]({page}) of OpenFlux, made from its text "
        f"([CC BY 4.0]({REPOSITORY}/blob/main/content/learn/LICENSE.md))."
    )
    cells = [{"cell_type": "markdown", "metadata": {}, "source": lines(intro)}]

    def write(text):
        text = markdown(text, course, chapter)
        if text:
            cells.append({"cell_type": "markdown", "metadata": {}, "source": lines(text)})

    def run(code):
        cells.append({"cell_type": "code", "execution_count": None, "metadata": {}, "outputs": [], "source": lines(code)})

    at, output_of = 0, None
    for match in BLOCK.finditer(body):
        kind, content = match.groups()
        between = body[at : match.start()]
        if kind == "python":
            write(between)
            run(content.rstrip())
            output_of = cells[-1]
        elif kind == "sh":
            write(between)
            run(shell(content))
            output_of = None
        elif kind == "text" and output_of and not between.strip():
            output_of["outputs"] = [{"name": "stdout", "output_type": "stream", "text": lines(content)}]
            output_of = None
        else:
            continue  # stays in the Markdown
        at = match.end()
    write(body[at:])
    for number, cell in enumerate(cells):
        cell["id"] = f"cell-{number}"
    document = {
        "cells": [dict(sorted(cell.items())) for cell in cells],
        "metadata": {
            "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
            "language_info": {"name": "python"},
        },
        "nbformat": 4,
        "nbformat_minor": 5,
    }
    return json.dumps(document, indent=1, ensure_ascii=False) + "\n"


def notebooks():
    """The path and the content of every notebook."""
    for path in sorted((ROOT / "content/learn").glob("*/course.json")):
        course = json.loads(path.read_text(encoding="utf-8"))
        for chapter in course["chapters"]:
            target = chapter.get("notebook", "")
            if target.startswith(FOLDER):
                yield ROOT / target, notebook(course["id"], chapter["id"], target)


def main():
    check = "--check" in sys.argv[1:]
    old = []
    for path, content in notebooks():
        if not path.exists() or path.read_text(encoding="utf-8") != content:
            old.append(str(path.relative_to(ROOT)))
            if not check:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
    if check and old:
        raise SystemExit("out of date, run content/learn/notebooks.py: " + ", ".join(old))
    print("\n".join(old) or "nothing to do")


if __name__ == "__main__":
    main()
