//! # openflux-io
//!
//! Conversion between external data formats and the OpenFlux model. The core
//! model and solvers know nothing about files; everything format-specific lives
//! here.
//!
//! * [`matpower`]: MATPOWER case files (`.m`, case format version 2).
//! * [`psse`]: PSS/E power-flow raw data files (`.raw`, versions 29 to 35).
//! * [`matpower_writer`] and [`psse_writer`]: the same two, written.
//! * [`pandapower`]: nets written by `pandapower.to_json` (`.json`).
//! * [`cdf`]: the IEEE Common Data Format (`.cdf` or `.txt`).
//! * [`json`]: the native OpenFlux network format (`openflux.network`, JSON).
//! * [`results`]: machine-readable power-flow results (`openflux.powerflow-result`).
//! * [`continuation`]: continuation power-flow requests and results
//!   (`openflux.continuation-result`).
//! * [`diagnosis`]: why a power flow has no solution (`openflux.diagnosis`).
//! * [`screening`]: N-1 and N-2 outage screening (`openflux.screening-result`).
//! * [`series`]: a power flow for every step of a load profile (`openflux.series-result`).
//! * [`examples`]: a few networks that are part of the program.
//!
//! [`import_network`] and [`import_text`] pick the reader from the file extension
//! and report what a network could not represent; [`load_network`] returns the
//! network alone.

pub mod api;
pub mod balance;
pub mod capacity;
pub mod cdf;
pub mod continuation;
pub mod diagnosis;
pub mod examples;
pub mod json;
pub mod matpower;
mod matpower_expr;
pub mod matpower_writer;
pub mod pandapower;
pub mod psse;
pub mod psse_writer;
pub mod results;
pub mod screening;
pub mod series;

use std::path::Path;

use openflux_core::network::ModelError;

/// Errors of the I/O layer.
#[derive(Debug, thiserror::Error)]
pub enum IoError {
    /// File system error.
    #[error("{path}: {source}")]
    File {
        /// Path involved.
        path: String,
        /// Underlying error.
        source: std::io::Error,
    },
    /// Syntax or content error in a case file, with its 1-based line number.
    #[error("line {line}: {message}")]
    Parse {
        /// 1-based line number.
        line: usize,
        /// Explanation.
        message: String,
    },
    /// The data could not be turned into a network.
    #[error("invalid model: {0}")]
    Model(#[from] ModelError),
    /// JSON syntax or schema error.
    #[error("JSON: {0}")]
    Json(#[from] serde_json::Error),
    /// An element of a network document with an impossible value, such as a bus that does not exist.
    #[error("{0}")]
    Element(String),
    /// Unknown or unsupported format.
    #[error("unsupported format: {0}")]
    Unsupported(String),
    /// A built-in example that does not exist: its name, and those that do.
    #[error("no example {0:?}; the examples are {1}")]
    UnknownExample(String, String),
}

/// A network read from another format.
#[derive(Debug, Clone)]
pub struct Import {
    /// The network.
    pub network: openflux_core::Network,
    /// What the file holds and the network does not, or only approximately, in
    /// sentences for the user. Show them: they can change the results.
    pub notes: Vec<String>,
    /// Where every bus is, in the order of the network, if the file says so: x
    /// to the right and y upwards, in units that only this file has.
    pub places: Option<Vec<[f64; 2]>>,
}

/// Reads a network from the text of a file. The extension of `file_name` picks
/// the format: `.m` for MATPOWER, `.raw` for PSS/E, and
/// `.json` for the native one or a pandapower net, whichever it holds. A file in
/// the IEEE Common Data Format is known by its content, for it has many extensions.
pub fn import_text(text: &str, file_name: &str) -> Result<Import, IoError> {
    // Editors on Windows put a byte-order mark before UTF-8.
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let path = Path::new(file_name);
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let extension = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase());
    match extension.as_deref() {
        Some("m") => matpower::parse(text)?.to_import(&stem),
        Some("raw") => psse::parse(text)?.to_import(&stem),
        Some("json") if pandapower::is_net(text) => pandapower::parse(text, &stem),
        Some("json") => Ok(Import {
            network: json::from_json_str(text)?,
            notes: Vec::new(),
            places: None,
        }),
        _ if cdf::is_cdf(text) => cdf::parse(text, &stem),
        other => Err(IoError::Unsupported(format!(
            "cannot infer the format of {file_name} from extension {:?} (expected .m, .raw, .json, or a file in the IEEE Common Data Format)",
            other.unwrap_or("")
        ))),
    }
}

/// Reads a network from a file; see [`import_text`].
pub fn import_network(path: &Path) -> Result<Import, IoError> {
    let bytes = std::fs::read(path).map_err(|source| IoError::File {
        path: path.display().to_string(),
        source,
    })?;
    // Names in PSS/E and MATPOWER files are often in Latin-1, where every byte
    // is the character of the same number.
    let text = String::from_utf8(bytes)
        .unwrap_or_else(|e| e.into_bytes().iter().map(|&b| char::from(b)).collect());
    import_text(&text, &path.to_string_lossy())
}

/// Reads a network from a file and drops the notes of [`import_network`].
pub fn load_network(path: &Path) -> Result<openflux_core::Network, IoError> {
    Ok(import_network(path)?.network)
}
