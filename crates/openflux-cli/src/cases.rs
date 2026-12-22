//! Case files, and the networks that are part of the program.

use std::path::Path;

use openflux_io::{Import, IoError, examples};

/// Reads a case file, or an example such as `example:ieee14`.
pub fn open(case: &Path) -> Result<Import, String> {
    examples::open(case).map_err(|e| match e {
        // Names the file itself.
        IoError::File { .. } => e.to_string(),
        _ => format!("{}: {e}", case.display()),
    })
}
