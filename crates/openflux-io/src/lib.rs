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
    /// A file of another program, that opens after a conversion: which one.
    #[error("{0}")]
    OtherProgram(String),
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

/// How to get a file that opens here from one that does not, by its extension.
/// Only name a way out that exists: people will try it.
fn way_out(extension: &str) -> Option<&'static str> {
    Some(match extension {
        "xlsx" | "p" | "pkl" => {
            "a pandapower net opens as JSON. Save it with pandapower.to_json(net, \"net.json\") and open that file."
        }
        "mat" => {
            "a .mat file does not open here, but the text file of the same case does. Make it in MATLAB or Octave with savecase(\"case.m\", mpc) and open that file."
        }
        "sav" => {
            "a .sav file of PSS/E is binary and opens only in PSS/E. Save the case there as a RAW file (.raw) and open that."
        }
        "pwb" | "aux" => {
            "a PowerWorld case does not open here. In PowerWorld, choose File > Save Case As, pick the PTI (PSS/E) raw format, and open that .raw file."
        }
        "xml" | "zip" | "rdf" => {
            "a CIM or CGMES model does not open here, but pandapower reads it (with lxml installed). In Python: from pandapower.converter.cim import from_cim; net = from_cim.from_cim(file_list=[\"model.zip\"]), then pandapower.to_json(net, \"net.json\"), and open that file. More: https://openflux.eu/learn/guides/cgmes-python"
        }
        "uct" => {
            "a UCTE file does not open here, but pandapower reads it. In Python: from pandapower.converter.ucte import from_ucte; net = from_ucte(\"net.uct\"), then pandapower.to_json(net, \"net.json\"), and open that file."
        }
        "nc" | "h5" => {
            "a PyPSA network does not open as a file, but it does in Python: openflux.pypsa.from_pypsa(n, snapshot).network, with n the network in PyPSA."
        }
        "dss" => {
            "an OpenDSS circuit describes every phase, and OpenFlux solves balanced networks with one phase. There is no conversion."
        }
        "csv" | "tsv" | "xls" | "ods" => {
            "a table does not say which network it is. Networks open as MATPOWER (.m), PSS/E (.raw), pandapower or OpenFlux JSON (.json), or in the IEEE Common Data Format."
        }
        _ => return None,
    })
}

/// Reads the native format. JSON of another program gets a plain answer instead
/// of the first field that is not in the schema.
fn parse_json(text: &str) -> Result<openflux_core::Network, IoError> {
    json::from_json_str(text).map_err(|error| {
        let native = |v: &serde_json::Value| v.get("format").is_some() || v.get("buses").is_some();
        match serde_json::from_str::<serde_json::Value>(text) {
            Ok(value) if !native(&value) => IoError::OtherProgram(
                "this JSON file is not a network of OpenFlux or of pandapower (pandapower.to_json). \
                 A network of another program opens as MATPOWER (.m) or PSS/E (.raw), if that program can write it."
                    .into(),
            ),
            _ => error,
        }
    })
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
            network: parse_json(text)?,
            notes: Vec::new(),
            places: None,
        }),
        _ if cdf::is_cdf(text) => cdf::parse(text, &stem),
        other => {
            let extension = other.unwrap_or("");
            Err(match way_out(extension) {
                Some(advice) => IoError::OtherProgram(advice.into()),
                None => IoError::Unsupported(format!(
                    "cannot infer the format of {file_name} from extension {extension:?} (expected .m, .raw, .json, or a file in the IEEE Common Data Format)"
                )),
            })
        }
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
