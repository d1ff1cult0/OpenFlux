#!/usr/bin/env python3
"""The MCP server as files that assistants can install.

    python3 packaging/mcp/mcpb.py bundle target/dist/openflux linux-x86_64 dist
    python3 packaging/mcp/mcpb.py server dist v0.21.0 > server.json

`bundle` packs a program into dist/openflux-<version>-<platform>.mcpb
(https://github.com/modelcontextprotocol/mcpb), and tests the result: it unpacks the
bundle, starts the server as its manifest says and solves a case. The program must
run on this machine. `server` writes the entry for the MCP registry
(https://registry.modelcontextprotocol.io) with all bundles in a folder and their
checksums. Both are run by .github/workflows/release.yml.

No version is written here: the program states it, with its list of tools, and
`server` compares it with the tag.
"""

import hashlib
import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
REPOSITORY = "https://github.com/d1ff1cult0/OpenFlux"
# As compatibility.platforms names the systems. A manifest cannot name a processor.
SYSTEMS = {"linux": "linux", "macos": "darwin", "windows": "win32"}
PLATFORMS = ("linux-x86_64", "linux-aarch64", "macos-aarch64", "macos-x86_64", "windows-x86_64")
FILES = {
    "icon.png": HERE / "icon.png",
    "LICENSE": ROOT / "LICENSE",
    "NOTICE": ROOT / "NOTICE",
    "LICENSE.pglib-opf": ROOT / "crates/openflux-io/cases/LICENSE.pglib-opf",
    # Written by scripts/third_party_licenses.py.
    "THIRD-PARTY-LICENSES.txt": ROOT / "THIRD-PARTY-LICENSES.txt",
}


def talk(command: list[str], *requests: tuple[str, dict]) -> list[dict]:
    """The results of the requests, in a session that starts with a handshake."""
    hello = {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "mcpb.py", "version": "0"}}
    messages = [
        {"jsonrpc": "2.0", "id": i, "method": method, "params": params}
        for i, (method, params) in enumerate((("initialize", hello), *requests))
    ]
    messages.insert(1, {"jsonrpc": "2.0", "method": "notifications/initialized"})
    text = "".join(json.dumps(m) + "\n" for m in messages)
    out = subprocess.run(command, input=text, capture_output=True, check=True, encoding="utf-8", timeout=120).stdout
    return [json.loads(line)["result"] for line in out.splitlines()]


def manifest(program: str, system: str, version: str, tools: list[dict]) -> dict:
    return {
        "manifest_version": "0.3",
        "name": "openflux",
        "display_name": "OpenFlux",
        "version": version,
        "description": "Power-flow studies on electricity networks: what-if questions, outages, loading limits.",
        "long_description": (
            "Lets an assistant describe a network, solve its AC or DC power flow with changes, look for the "
            "reason if there is no solution, screen outages, find how much every bus can take and the maximum "
            "loading, and run a load profile. The numbers come from the OpenFlux engine, on your computer.\n\n"
            "Give the full path of a MATPOWER, PSS/E, IEEE CDF, pandapower or OpenFlux file, or use a built-in "
            "example: `example:ieee14`, `example:epri39` or `example:ieee118`. Files are read and never changed. "
            "What a tool returns is read by the assistant, so it reaches the company that runs the model."
        ),
        "author": {"name": "The OpenFlux contributors", "url": REPOSITORY},
        "repository": {"type": "git", "url": REPOSITORY},
        "homepage": "https://openflux.eu",
        "documentation": f"{REPOSITORY}/blob/main/crates/openflux-cli/README.md#with-an-ai-assistant",
        "support": f"{REPOSITORY}/issues",
        "icon": "icon.png",
        "license": "Apache-2.0",
        "keywords": ["power flow", "electricity grid", "power systems", "contingency analysis"],
        "server": {
            "type": "binary",
            "entry_point": f"server/{program}",
            "mcp_config": {"command": f"${{__dirname}}/server/{program}", "args": ["mcp"]},
        },
        "tools": [{"name": t["name"], "description": t["description"]} for t in tools],
        "compatibility": {"platforms": [system]},
    }


def bundle(program: Path, platform: str, folder: Path) -> Path:
    if platform not in PLATFORMS:
        raise SystemExit(f"unknown platform {platform}")
    server, tools = talk([str(program.resolve()), "mcp"], ("tools/list", {}))
    version, tools = server["serverInfo"]["version"], tools["tools"]
    system = SYSTEMS[platform.split("-")[0]]
    name = "openflux.exe" if system == "win32" else "openflux"
    described = manifest(name, system, version, tools)
    contents = {"manifest.json": json.dumps(described, indent=2).encode(), f"server/{name}": program.read_bytes()}
    contents |= {inside: file.read_bytes() for inside, file in FILES.items()}
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"openflux-{version}-{platform}.mcpb"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for inside, data in contents.items():
            info = zipfile.ZipInfo(inside)  # a fixed date: the same input gives the same file
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3  # Unix, so that the permissions below count
            info.external_attr = (0o100755 if inside.startswith("server/") else 0o100644) << 16
            archive.writestr(info, data)
    test(target)
    return target


def test(target: Path) -> None:
    """Does what a client does: unpack, start as the manifest says, use a tool."""
    with tempfile.TemporaryDirectory() as folder:
        with zipfile.ZipFile(target) as archive:
            for info in archive.infolist():
                Path(archive.extract(info, folder)).chmod(info.external_attr >> 16 & 0o777)
        described = json.loads((Path(folder) / "manifest.json").read_text("utf-8"))
        config = described["server"]["mcp_config"]
        command = [part.replace("${__dirname}", folder) for part in (config["command"], *config["args"])]
        solve = {"name": "solve_power_flow", "arguments": {"case": "example:ieee118"}}
        server, tools, answer = talk(command, ("tools/list", {}), ("tools/call", solve))
    assert server["serverInfo"]["version"] == described["version"]
    assert [t["name"] for t in tools["tools"]] == [t["name"] for t in described["tools"]]
    text = answer["content"][0]["text"]
    # As in README.md.
    assert not answer["isError"] and "4242.000 MW" in text, text


def server(folder: Path, tag: str) -> dict:
    version = tag.removeprefix("v")
    packages = []
    for platform in PLATFORMS:
        file = folder / f"openflux-{version}-{platform}.mcpb"  # fails for a bundle of another version
        with zipfile.ZipFile(file) as archive:
            inside = json.loads(archive.read("manifest.json"))["version"]
        if inside != version:
            raise SystemExit(f"{file.name} has version {inside}, not {version}")
        packages.append(
            {
                "registryType": "mcpb",
                "identifier": f"{REPOSITORY}/releases/download/{tag}/{file.name}",
                "version": version,
                "fileSha256": hashlib.sha256(file.read_bytes()).hexdigest(),
                "transport": {"type": "stdio"},
            }
        )
    return {
        "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
        "name": "io.github.d1ff1cult0/openflux",
        "title": "OpenFlux",
        # At most 100 characters.
        "description": "Power-flow studies on electricity networks: what-if questions, outages, loading limits.",
        "version": version,
        "websiteUrl": "https://openflux.eu/engineer/install#assistant",
        "icons": [{"src": "https://openflux.eu/icon.svg", "mimeType": "image/svg+xml"}],
        "repository": {"url": REPOSITORY, "source": "github"},
        "packages": packages,
    }


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["bundle", program, platform, folder]:
            print(bundle(Path(program), platform, Path(folder)))
        case ["server", folder, tag]:
            print(json.dumps(server(Path(folder), tag), indent=2))
        case _:
            raise SystemExit(__doc__)
