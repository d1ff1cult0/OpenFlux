//! # openflux-io
//!
//! Conversion between external data formats and the OpenFlux model. The core
//! model and solvers know nothing about files; everything format-specific lives
//! here.
//!
//! * [`matpower`]: MATPOWER case files (`.m`, case format version 2).
//! * [`json`]: the native OpenFlux network format (`openflux.network`, JSON).
//! * [`results`]: machine-readable power-flow results (`openflux.powerflow-result`).
//! * [`continuation`]: continuation power-flow requests and results
//!   (`openflux.continuation-result`).
//! * [`screening`]: N-1 and N-2 outage screening (`openflux.screening-result`).
//!
//! [`load_network`] picks the reader from the file extension.

pub mod api;
pub mod continuation;
pub mod json;
pub mod matpower;
pub mod results;
pub mod screening;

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
    /// Unknown or unsupported format.
    #[error("unsupported format: {0}")]
    Unsupported(String),
}

/// Reads a network from a file: `.m` as MATPOWER, `.json` as the native format.
pub fn load_network(path: &Path) -> Result<openflux_core::Network, IoError> {
    let text = std::fs::read_to_string(path).map_err(|source| IoError::File {
        path: path.display().to_string(),
        source,
    })?;
    let fallback_name = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    match path.extension().and_then(|e| e.to_str()) {
        Some("m") => matpower::parse(&text)?.to_network(&fallback_name),
        Some("json") => json::from_json_str(&text),
        other => Err(IoError::Unsupported(format!(
            "cannot infer the format of {} from extension {:?} (expected .m or .json)",
            path.display(),
            other.unwrap_or("")
        ))),
    }
}
