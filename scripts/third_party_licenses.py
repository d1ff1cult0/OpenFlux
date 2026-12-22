#!/usr/bin/env python3
"""Licence texts of all crates compiled into the given packages.

    python3 scripts/third_party_licenses.py openflux-cli openflux-server > THIRD-PARTY-LICENSES.txt

A crate without a licence file is listed with its licence and authors; the text
of MIT, the licence of all such crates today, is in the output from other crates.
Fails if a crate states no licence, or has neither a licence file nor MIT as a choice.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

NAMES = ("license", "licence", "copying", "notice", "unlicense", "copyright")


def cargo(*args: str) -> str:
    return subprocess.run(["cargo", *args], check=True, capture_output=True, text=True).stdout


def main(packages: list[str]) -> int:
    if not packages:
        print(__doc__, file=sys.stderr)
        return 1
    metadata = json.loads(cargo("metadata", "--locked", "--format-version", "1"))
    by_key = {(p["name"], p["version"]): p for p in metadata["packages"]}
    used = set()
    for package in packages:
        # Normal dependencies only, for all targets: what may end up in a binary.
        tree = cargo("tree", "--locked", "-p", package, "-e", "normal", "--target", "all", "--prefix", "none", "-f", "{p}")
        for line in tree.splitlines():
            name, version = line.split()[:2]
            used.add((name, version.removeprefix("v")))
    print("OpenFlux is licensed under the Apache License 2.0 (see LICENSE).")
    print("Its programs contain the following libraries.\n")
    texts: dict[str, list[str]] = {}
    problems = []
    for key in sorted(used):
        package = by_key[key]
        if package["source"] is None:
            continue  # this workspace
        label = f"{key[0]} {key[1]}"
        licence = package["license"]
        if not licence:
            problems.append(f"{label}: no licence stated")
            continue
        print(f"- {label}: {licence}, {package.get('repository') or 'no repository'}")
        folder = Path(package["manifest_path"]).parent
        files = [f for f in sorted(folder.iterdir()) if f.is_file() and f.name.lower().startswith(NAMES)]
        for file in files:
            texts.setdefault(file.read_text(encoding="utf-8", errors="replace").strip(), []).append(label)
        if not files:
            if "MIT" not in re.split(r"[\s()/]+", licence):
                problems.append(f"{label}: no licence text for {licence}")
            authors = ", ".join(re.sub(r"\s*<.*?>", "", a) for a in package["authors"]) or "its contributors"
            print(f"  (the package has no licence file; copyright {authors})")
    for text, labels in texts.items():
        print(f"\n{'=' * 78}\n{', '.join(labels)}\n{'=' * 78}\n\n{text}")
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
