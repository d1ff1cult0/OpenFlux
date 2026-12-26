# The openflux command

```sh
cargo install --locked --git https://github.com/d1ff1cult0/OpenFlux openflux-cli
```

A case is a MATPOWER case (`.m`), a PSS/E file (`.raw`), an OpenFlux network or a file of `pandapower.to_json` (`.json`) or a
built-in example: `example:ieee14`, `example:epri39`, `example:ieee118`. `openflux help
<command>` lists the options. The paths below are those of the repository.

```sh
# Solve a case (AC by default) and print a summary
openflux solve validation/cases/pglib/pglib_opf_case14_ieee.m --format summary

# DC power flow, machine-readable result (openflux.powerflow-result v0)
openflux solve validation/cases/pglib/pglib_opf_case118_ieee.m --method dc --format json

# Maximum loading and PV curve (continuation power flow); --format json or csv for the curve
openflux cpf validation/cases/pglib/pglib_opf_case118_ieee.m

# Share the difference between generation and load over all generators, for cases whose set points do not cover it
openflux balance validation/cases/pglib/pglib_opf_case300_ieee.m -o case300.json

# Every single-branch outage (N-1; --pairs for N-2): overloads, voltages, load cut off;
# --overload-percent 120 allows branches 120 % of rating A
openflux screen validation/cases/pglib/pglib_opf_case118_ieee.m

# Every generator outage; the other generators take over its output (--lost-generation slack: the slack bus).
# --outages all takes out branches and generators, --list FILE.json a list such as
# [[3], {"name": "Unit 2 and a line", "branches": [7], "generators": [2]}]
openflux screen validation/cases/pglib/pglib_opf_case118_ieee.m --outages generators

# How much generation (--load: consumption) can be connected at every bus, one at a time;
# --n-1 asks that the limits hold after every single-branch outage too
openflux capacity validation/cases/pglib/pglib_opf_case118_ieee.m --n-1

# A power flow for every step of a load profile (CSV: time,load or time,load_mw,generation_mw@12, ...);
# 8,760 hours of this case take about 0.3 s on six cores
openflux series validation/cases/pglib/pglib_opf_case118_ieee.m profile.csv

# PTDF or LODF of the DC power flow as CSV: a row per branch, a column per bus (--ptdf) or per
# outage (--lodf, empty where the outage splits the network)
openflux factors validation/cases/pglib/pglib_opf_case118_ieee.m --ptdf -o ptdf.csv

# Check a case for structural and physical problems
openflux check validation/cases/openflux/of_5bus_edge.m

# Convert a PSS/E RAW file to a MATPOWER case, or either of them to the native JSON format
openflux convert crates/openflux-io/tests/data/powermodels/case30.raw -o case30.m
```

`openflux solve` options: `--method ac|dc`, `--tol <pu>` (default 1e-8),
`--max-iter <n>` (default 10), `--flat-start`, `--enforce-q-limits`, `--format summary|json|csv`
(`--table buses|branches|generators` for CSV),
`-o <file>`. Exit codes: 0 success, 1 usage or I/O error, 2 not converged or
numerical failure, 3 invalid network.

## With an AI assistant

`openflux mcp` offers the studies as tools to programs that support the
[Model Context Protocol](https://modelcontextprotocol.io). It runs on your computer, so it
works with programs that are installed there, and not with a chat in the browser or on a phone.

First get the program itself: unpack the file for your system from the
[latest release](https://github.com/d1ff1cult0/OpenFlux/releases/latest) in a folder where it can
stay, or build it with the `cargo install` command above. macOS blocks a program that a browser
downloaded until you allow it under System Settings > Privacy & Security. Check that it works:

```sh
openflux solve example:ieee14    # or with the path in front: /Users/you/openflux/openflux
```

Below, replace `/full/path/to/openflux` by where the program is; `which openflux` (Windows:
`where.exe openflux`) tells you if it is on your `PATH`. On Windows it ends in `openflux.exe`, and
inside JSON every backslash is written twice: `"C:\\Tools\\openflux.exe"`.

**Claude Desktop.** Every release has an extension, so that you can skip all of the
above: download the `.mcpb` file for your system from the
[latest release](https://github.com/d1ff1cult0/OpenFlux/releases/latest) (`macos-aarch64` is for
Apple silicon, `macos-x86_64` for Intel). In Settings > Desktop app, press Manage next to
Extensions, then Advanced settings > Install Extension, and choose the file. Older versions of
Claude Desktop have Settings > Extensions instead.

Without the extension: open Settings > Developer > Edit Config, add this to the file, and quit and
restart Claude Desktop.

```json
{
  "mcpServers": {
    "openflux": { "command": "/full/path/to/openflux", "args": ["mcp"] }
  }
}
```

If the file already has `"mcpServers"`, add only the line with `"openflux"` to it.

**Claude Code.** Without `--scope user` it would work in the current folder only.

```sh
claude mcp add --scope user openflux -- /full/path/to/openflux mcp
```

In a session, `/mcp` shows whether it is connected.

**VS Code** with Copilot. Run *MCP: Add Server* from the Command Palette, choose
*Command (stdio)*, enter `/full/path/to/openflux mcp`, the name `openflux`, and *Global* >
*Copilot Global*. Or write it in `~/.copilot/mcp-config.json` yourself:

```json
{
  "mcpServers": {
    "openflux": { "type": "stdio", "command": "/full/path/to/openflux", "args": ["mcp"], "tools": ["*"] }
  }
}
```

**Codex**, also for the ChatGPT desktop app:

```sh
codex mcp add openflux -- /full/path/to/openflux mcp
```

**Other programs** mostly take the JSON of Claude Desktop, in a settings file of their own.

Then ask, for example: *"Use OpenFlux to take the line between buses 38 and 65 of
example:ieee118 out of service. What is overloaded, and does it help to run generator 4 at
150 MW?"* For your own network, name the file with its full path, such as
`/Users/you/grid.m`: the tools open files on your computer, not files attached to a chat.

The assistant can describe a network, solve it with changes, look for the reason if there is no
solution, screen outages, find the connection capacity and the maximum loading, and run a load
profile. The numbers come from the
engine, on your computer; the tools read the case files they are given and write none. What a
tool returns is read by the assistant, so it reaches the company that runs the model.
