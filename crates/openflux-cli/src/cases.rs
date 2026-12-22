//! Case files, and a few networks that are part of the program.

use std::path::Path;

use openflux_io::{Import, IoError, import_network, import_text};

/// From the IEEE PES Power Grid Library (PGLib-OPF v23.07, CC BY 4.0); the files
/// name their sources.
const EXAMPLES: [(&str, &str); 3] = [
    (
        "ieee14",
        include_str!("../../../validation/cases/pglib/pglib_opf_case14_ieee.m"),
    ),
    (
        "epri39",
        include_str!("../../../validation/cases/pglib/pglib_opf_case39_epri.m"),
    ),
    (
        "ieee118",
        include_str!("../../../validation/cases/pglib/pglib_opf_case118_ieee.m"),
    ),
];

/// Reads a case file, or an example such as `example:ieee14`.
pub fn open(case: &Path) -> Result<Import, String> {
    let shown = case.display();
    let Some(name) = case.to_str().and_then(|c| c.strip_prefix("example:")) else {
        return import_network(case).map_err(|e| match e {
            // Names the file itself.
            IoError::File { .. } => e.to_string(),
            _ => format!("{shown}: {e}"),
        });
    };
    let Some((_, text)) = EXAMPLES.iter().find(|e| e.0 == name) else {
        let names: Vec<String> = EXAMPLES
            .iter()
            .map(|e| format!("example:{}", e.0))
            .collect();
        return Err(format!("{shown}: the examples are {}", names.join(", ")));
    };
    import_text(text, "example.m").map_err(|e| format!("{shown}: {e}"))
}
