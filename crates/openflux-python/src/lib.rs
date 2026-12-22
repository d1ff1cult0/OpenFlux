//! # openflux-python
//!
//! Native half of the `openflux` Python package (`openflux._openflux`). Like
//! the WebAssembly binding it is deliberately thin: it owns a parsed network
//! and returns the JSON documents of [`openflux_io`]. The Python half in
//! `python/openflux/` turns them into dictionaries and NumPy arrays. Solves
//! release the interpreter lock, so threads run in parallel.

use std::path::PathBuf;

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

use openflux_io::{IoError, api, continuation, json, load_network, matpower, results};
use openflux_solver::{AcOptions, CpfOptions, Initialization};

fn to_py(e: IoError) -> PyErr {
    match e {
        // Keeps the exception class (FileNotFoundError, PermissionError, ...).
        IoError::File { path, source } => {
            std::io::Error::new(source.kind(), format!("{path}: {source}")).into()
        }
        other => PyValueError::new_err(other.to_string()),
    }
}

fn check_tolerance(tolerance_pu: f64) -> PyResult<()> {
    if tolerance_pu > 0.0 && tolerance_pu.is_finite() {
        Ok(())
    } else {
        Err(PyValueError::new_err(format!(
            "tolerance_pu must be positive, got {tolerance_pu}"
        )))
    }
}

fn initialization(flat_start: bool) -> Initialization {
    if flat_start {
        Initialization::Flat
    } else {
        Initialization::CaseData
    }
}

/// A parsed, immutable network.
#[pyclass(frozen, module = "openflux._openflux")]
struct NativeNetwork {
    net: openflux_core::Network,
}

#[pymethods]
impl NativeNetwork {
    /// Reads a `.m` (MATPOWER) or `.json` (`openflux.network`) file.
    #[staticmethod]
    fn from_file(py: Python<'_>, path: PathBuf) -> PyResult<Self> {
        let net = py.detach(|| load_network(&path)).map_err(to_py)?;
        Ok(Self { net })
    }

    /// Parses an `openflux.network` document.
    #[staticmethod]
    fn from_json(text: &str) -> PyResult<Self> {
        let net = json::from_json_str(text).map_err(to_py)?;
        Ok(Self { net })
    }

    /// Parses the text of a MATPOWER case.
    #[staticmethod]
    fn from_matpower(text: &str, name: &str) -> PyResult<Self> {
        let net = matpower::parse(text)
            .and_then(|case| case.to_network(name))
            .map_err(to_py)?;
        Ok(Self { net })
    }

    #[getter]
    fn name(&self) -> &str {
        &self.net.name
    }

    #[getter]
    fn base_mva(&self) -> f64 {
        self.net.base_mva()
    }

    /// Numbers of buses, branches, generators, loads and shunts.
    fn counts(&self) -> (usize, usize, usize, usize, usize) {
        let n = &self.net;
        (
            n.buses().len(),
            n.branches().len(),
            n.generators().len(),
            n.loads().len(),
            n.shunts().len(),
        )
    }

    fn to_json(&self) -> String {
        json::to_json_string(&self.net)
    }

    /// `openflux.check-report` document as JSON text.
    fn check(&self, py: Python<'_>) -> String {
        py.detach(|| results::check_to_json(&self.net).to_string())
    }

    /// `openflux.powerflow-result` document as JSON text.
    fn solve(
        &self,
        py: Python<'_>,
        method: &str,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> PyResult<String> {
        check_tolerance(tolerance_pu)?;
        let method = api::parse_method(method).ok_or_else(|| {
            PyValueError::new_err(format!("unknown method {method:?} (expected 'ac' or 'dc')"))
        })?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        Ok(py.detach(|| {
            api::run_powerflow(&self.net, method, &options)
                .0
                .to_string()
        }))
    }

    /// `openflux.continuation-result` document as JSON text.
    fn maximum_loading(
        &self,
        py: Python<'_>,
        direction: &str,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
    ) -> PyResult<String> {
        check_tolerance(tolerance_pu)?;
        let direction = continuation::parse_direction(direction).ok_or_else(|| {
            PyValueError::new_err(format!(
                "unknown direction {direction:?} (expected 'load_and_generation' or 'load_only')"
            ))
        })?;
        let options = CpfOptions {
            direction,
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            ..CpfOptions::default()
        };
        Ok(py.detach(|| {
            continuation::run_continuation(&self.net, &options)
                .0
                .to_string()
        }))
    }
}

#[pymodule]
fn _openflux(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add("__version__", env!("CARGO_PKG_VERSION"))?;
    m.add_class::<NativeNetwork>()
}
