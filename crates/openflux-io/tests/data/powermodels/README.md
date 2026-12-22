# PSS/E test files from PowerModels.jl

Unchanged copies from [PowerModels.jl](https://github.com/lanl-ansi/PowerModels.jl)
(commit a4dc996, `test/data/pti/` and `test/data/matpower/`), BSD licence in
[LICENSE.md](LICENSE.md).

`case24` and `case30` exist in both formats, so each `.raw` file has an
independent description of the same network. The two `three_winding_*` files come
with solved voltages in PowerModels' own tests (`test/psse.jl`).
`crates/openflux-io/tests/psse.rs` reads them.
