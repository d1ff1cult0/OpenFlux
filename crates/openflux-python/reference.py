"""Writes the reference of the Python package for the website, from its signatures and docstrings.

    python3 crates/openflux-python/reference.py          # write web/src/app/engineer/python/reference.json
    python3 crates/openflux-python/reference.py --check  # fail if the file is out of date

It reads the source without importing it, so it needs only Python itself.
"""

import ast
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "python" / "openflux"
TARGET = HERE.parents[1] / "web/src/app/engineer/python/reference.json"
MODULES = {"openflux": "__init__.py", "openflux.pandapower": "pandapower.py", "openflux.pypsa": "pypsa.py", "openflux.matrices": "matrices.py"}
INLINE = re.compile(r"``(.+?)``|:\w+:`~?(.+?)`", re.S)


def exported(tree):
    for node in tree.body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == "__all__":
            return set(ast.literal_eval(node.value))
    raise SystemExit("a module without __all__")


def text_of(node):
    return ast.unparse(node).replace("'", '"')


def signature(name, node, method=False):
    """The call as it is written in Python, on one line if it fits."""
    a = node.args
    positional = a.posonlyargs + a.args
    defaults = [None] * (len(positional) - len(a.defaults)) + a.defaults
    parameters = []

    def add(argument, default, prefix=""):
        text = prefix + argument.arg + (f": {text_of(argument.annotation)}" if argument.annotation else "")
        if default is not None:
            text += (" = " if argument.annotation else "=") + text_of(default)
        parameters.append(text)

    for argument, default in list(zip(positional, defaults, strict=True))[1 if method else 0 :]:
        add(argument, default)
    if a.vararg:
        add(a.vararg, None, "*")
    elif a.kwonlyargs:
        parameters.append("*")
    for argument, default in zip(a.kwonlyargs, a.kw_defaults, strict=True):
        add(argument, default)
    if a.kwarg:
        add(a.kwarg, None, "**")
    result = f" -> {text_of(node.returns)}" if node.returns else ""
    line = f"{name}({', '.join(parameters)}){result}"
    return line if len(line) <= 88 else f"{name}(\n" + "".join(f"    {p},\n" for p in parameters) + f"){result}"


def inline(text, resolve):
    """Plain text and code, with the address of what the code names."""
    out, last = [], 0
    text = " ".join(text.split())
    for m in INLINE.finditer(text):
        out.append(text[last : m.start()])
        name = m[1] or m[2]
        # In plain code only names such as Network.link; "buses" can mean many things.
        to = resolve(name) if m[2] or re.fullmatch(r"\w+(\.\w+)+", name) else None
        out.append({"code": name} | ({"to": to} if to else {}))
        last = m.end()
    out.append(text[last:])
    return [part for part in out if part]


def blocks(doc, resolve):
    out = []
    for block in re.split(r"\n\s*\n", doc or ""):
        lines = block.split("\n")
        if lines[0].startswith(">>>"):
            out.append({"kind": "code", "text": block})
        elif lines[0].startswith("* "):
            items = re.split(r"^\* ", block, flags=re.M)[1:]
            out.append({"kind": "list", "items": [inline(item, resolve) for item in items]})
        elif block.strip():
            out.append({"kind": "text", "text": inline(block, resolve)})
    return out


def decorators(node):
    return {text_of(d).split("(")[0] for d in node.decorator_list}


def members_of(node, classes):
    """The public members in the order of the source, those of private bases first."""
    found = {}
    for base in node.bases:
        parent = classes.get(getattr(base, "id", ""))
        if parent is not None and parent.name.startswith("_"):
            found |= members_of(parent, classes)
    for item in node.body:
        name = getattr(item, "name", None) or getattr(getattr(item, "target", None), "id", "_")
        if not name.startswith("_") and isinstance(item, (ast.FunctionDef, ast.AnnAssign)):
            found[name] = item
    return found


def build():
    trees = {module: ast.parse((SOURCE / file).read_text("utf-8")) for module, file in MODULES.items()}
    names = {module: exported(tree) for module, tree in trees.items()}
    classes = {m: {n.name: n for n in t.body if isinstance(n, ast.ClassDef)} for m, t in trees.items()}
    ids = {f"{m}.{n}" for m in trees for n in names[m] if not n.startswith("__")} | set(MODULES)
    for m in trees:
        for name, node in classes[m].items():
            if name in names[m]:
                ids |= {f"{m}.{name}.{member}" for member in members_of(node, classes[m])}

    out = []
    for module, tree in trees.items():

        def resolver(scope, module=module):
            return lambda name: next((c for c in (f"{scope}.{name}", f"{module}.{name}", f"openflux.{name}", name) if c in ids), None)

        functions, types = [], []
        for node in tree.body:
            if getattr(node, "name", None) not in names[module]:
                continue
            anchor = f"{module}.{node.name}"
            resolve = resolver(anchor)
            entry = {"id": anchor, "name": node.name}
            if isinstance(node, ast.FunctionDef):
                functions.append(entry | {"signature": signature(node.name, node), "doc": blocks(ast.get_docstring(node), resolve)})
                continue
            fields = []
            for name, item in members_of(node, classes[module]).items():
                member = {"id": f"{anchor}.{name}", "name": name}
                if isinstance(item, ast.AnnAssign):
                    fields.append(member | {"signature": f"{name}: {text_of(item.annotation)}", "doc": []})
                    continue
                kind = decorators(item)
                if kind & {"property", "cached_property"}:
                    shown = f"{name}: {text_of(item.returns)}" if item.returns else name
                else:
                    shown = signature(f"{node.name}.{name}" if "classmethod" in kind else name, item, method=True)
                fields.append(member | {"signature": shown, "doc": blocks(ast.get_docstring(item), resolve)})
            types.append(entry | {"doc": blocks(ast.get_docstring(node), resolve), "members": fields})
        out.append({"id": module, "doc": blocks(ast.get_docstring(tree), resolver(module)), "functions": functions, "classes": types})
    missing = {f"{m}.{n}" for m in trees for n in names[m] if not n.startswith("__")} - {
        e["id"] for m in out for e in m["functions"] + m["classes"]
    } - set(MODULES)
    if missing:
        raise SystemExit(f"not found in the source: {', '.join(sorted(missing))}")
    return json.dumps(out, indent=1, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    text = build()
    if "--check" not in sys.argv:
        TARGET.write_text(text, "utf-8")
    elif TARGET.read_text("utf-8") != text:
        raise SystemExit("reference.json is out of date: run python3 crates/openflux-python/reference.py")
