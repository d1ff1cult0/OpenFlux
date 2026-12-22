//! A few networks that are part of the program, for a first try without a file.

use std::path::Path;

use crate::{Import, IoError, import_network, import_text};

/// From the IEEE PES Power Grid Library (PGLib-OPF v23.07, CC BY 4.0); the files name
/// their sources. They are copies of those in `validation/cases/pglib/`, inside this crate
/// so that a source package of it is complete.
const EXAMPLES: [(&str, &str); 3] = [
    ("ieee14", include_str!("../cases/pglib_opf_case14_ieee.m")),
    ("epri39", include_str!("../cases/pglib_opf_case39_epri.m")),
    ("ieee118", include_str!("../cases/pglib_opf_case118_ieee.m")),
];

/// Reads a case file, or an example such as `example:ieee14`.
///
/// # Errors
///
/// Those of [`import_network`], and [`IoError::UnknownExample`] for an example that does not exist.
pub fn open(case: &Path) -> Result<Import, IoError> {
    let Some(name) = case.to_str().and_then(|c| c.strip_prefix("example:")) else {
        return import_network(case);
    };
    let Some((_, text)) = EXAMPLES.iter().find(|e| e.0 == name) else {
        let names = EXAMPLES.map(|e| format!("example:{}", e.0));
        return Err(IoError::UnknownExample(name.to_owned(), names.join(", ")));
    };
    import_text(text, "example.m")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn examples_open_and_equal_the_validation_cases() {
        let cases = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../validation/cases/pglib");
        for (name, text) in EXAMPLES {
            let import = open(Path::new(&format!("example:{name}"))).unwrap();
            let file = cases.join(format!("{}.m", import.network.name));
            assert_eq!(std::fs::read_to_string(file).unwrap(), text, "{name}");
        }
        let error = open(Path::new("example:mars")).unwrap_err().to_string();
        assert!(error.contains("example:ieee14"), "{error}");
    }
}
