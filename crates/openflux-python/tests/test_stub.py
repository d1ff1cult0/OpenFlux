"""What type checkers read about the compiled module is what is in it."""

import ast
import inspect
from pathlib import Path

import openflux
from openflux import _openflux

PACKAGE = Path(openflux.__file__).parent


def test_the_stub_matches_the_module():
    stub = ast.parse((PACKAGE / "_openflux.pyi").read_text("utf-8")).body
    [native] = [node for node in stub if isinstance(node, ast.ClassDef)]
    names = {node.target.id for node in stub if isinstance(node, ast.AnnAssign)} | {native.name}
    assert names == {name for name in vars(_openflux) if name == "__version__" or not name.startswith("_")}

    described = {}
    for node in native.body:
        property_ = any(isinstance(d, ast.Name) and d.id == "property" for d in node.decorator_list)
        described[node.name] = None if property_ else [a.arg for a in node.args.args]
    present = {}
    for name, value in vars(_openflux.NativeNetwork).items():
        if not name.startswith("__"):
            method = getattr(_openflux.NativeNetwork, name)
            present[name] = list(inspect.signature(method).parameters) if callable(method) else None
    assert described == present
    assert "solve" in present and present["notes"] is None and present["from_json"] == ["text"]


def test_the_package_says_that_it_has_types():
    assert (PACKAGE / "py.typed").exists()
