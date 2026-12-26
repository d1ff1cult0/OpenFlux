# Packages elsewhere

Two ways to find and install OpenFlux outside this repository. Everything here is
prepared and nothing is published: the steps below need the owner of the GitHub account
`d1ff1cult0`.

## MCP registry

The [MCP registry](https://registry.modelcontextprotocol.io) lists servers for AI
assistants. The *Release* workflow makes `openflux-<version>-<platform>.mcpb` for each
platform with [`mcp/mcpb.py`](mcp/mcpb.py), solves a case with each of them, and writes
`server.json`, which names these files with their checksums. The version and the list of
tools come from the program, and a version other than that of the tag stops the release,
so there is no version to change by hand.

Once, after a release that contains `server.json` (0.19.0 does not):

1. Publish the draft release. The files must be public, because the registry looks for them.
2. Send it: `gh workflow run mcp-registry.yml -f tag=v<version>`. The registry recognises the
   GitHub account of the workflow, so there is no account to make and no login. By hand
   it is the same: download `server.json` of the release and
   [`mcp-publisher`](https://github.com/modelcontextprotocol/registry/releases), run
   `mcp-publisher login github`, open the page it names and type the code, then
   `mcp-publisher publish server.json`.
3. Look at the result:
   `https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.d1ff1cult0/openflux`
4. Let later releases be sent by themselves: `gh variable set MCP_REGISTRY_READY --body true`.

A version in the registry cannot be replaced: a mistake needs a new release. The registry
does not say for which system a file is, only its name does, so a client may ask the user
to choose.

Upkeep: none per release. The registry is a preview. If its login says "invalid audience",
put a newer version and checksum of `mcp-publisher` in
[`mcp-registry.yml`](../.github/workflows/mcp-registry.yml). If it calls the schema
deprecated, change `$schema` in `mcpb.py` as its
[changelog](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/server-json/CHANGELOG.md)
says. The bundles are not signed.

## conda-forge

[`conda-forge/recipe.yaml`](conda-forge/recipe.yaml) builds the Python package from the source
archive of a release, for `conda install -c conda-forge openflux-engine`.
The licence texts of the Rust libraries are collected during the build.

Once:

1. If there is a newer release, put its version and the checksum of its source archive in the recipe:
   `curl -L https://github.com/d1ff1cult0/OpenFlux/archive/refs/tags/v<version>.tar.gz | sha256sum`.
   Compare the Python version, dependencies and maturin with `crates/openflux-python/pyproject.toml`.
2. Fork [conda-forge/staged-recipes](https://github.com/conda-forge/staged-recipes), and on a new
   branch from `main` add the file as `recipes/openflux-engine/recipe.yaml`.
3. Open a pull request titled "Add openflux-engine" and go through its checklist. It is built
   for Linux, macOS and Windows; repair what fails.
4. When it is green, comment `@conda-forge-admin, please ping conda-forge/help-python-rust`.
   A volunteer reviews it, which can take days or weeks.
5. After the merge, accept the invitation to the conda-forge organisation that GitHub sends. The
   recipe now lives in `conda-forge/openflux-engine-feedstock`: remove it from this repository, and
   add the conda command to the install instructions.

Upkeep: a bot opens a pull request in the feedstock for every new release. Look at its builds, change
the dependencies in it if `pyproject.toml` changed, and merge it. Other bots ask now and then to
build again for a new Python or compiler. A package that nobody maintains is worse than none, so
do this only if a few minutes per release are available.

To build it on Linux, with [`rattler-build`](https://github.com/prefix-dev/rattler-build/releases) and
`conda_build_config.yaml` of [conda-forge-pinning](https://github.com/conda-forge/conda-forge-pinning-feedstock/tree/main/recipe):

```sh
rattler-build build -r packaging/conda-forge/recipe.yaml -m conda_build_config.yaml --output-dir /tmp/conda-out
```
