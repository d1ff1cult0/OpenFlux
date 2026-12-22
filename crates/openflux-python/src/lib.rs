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

use pyo3::types::{PyByteArray, PyDict};

use num_complex::Complex64;
use openflux_core::{BranchId, BusKind, GenId, Network};
use openflux_io::balance::run_balance;
use openflux_io::matpower_writer::to_matpower;
use openflux_io::screening::{
    LostGeneration, NamedOutage, OutageSet, Rules, check_overload_percent, run_screening,
};
use openflux_io::series::{Profile, SeriesError, SeriesOptions, network_at, run_series};
use openflux_io::{
    Import, IoError, api, continuation, import_network, json, matpower, psse, results,
};
use openflux_solver::batch::{Outage, Scenarios, solve_outages, solve_scenarios};
use openflux_solver::problem::checked_partition;
use openflux_solver::ybus::Ybus;
use openflux_solver::{
    AcOptions, AcPowerFlow, CpfOptions, Initialization, Method, PowerFlowError, PowerFlowSolution,
};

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

fn parse_method(name: &str) -> PyResult<Method> {
    api::parse_method(name).ok_or_else(|| {
        PyValueError::new_err(format!("unknown method {name:?} (expected 'ac' or 'dc')"))
    })
}

fn solver_error(e: PowerFlowError) -> PyErr {
    PyValueError::new_err(e.to_string())
}

/// The bytes of a table, for `numpy.frombuffer`.
fn float_bytes<'py>(
    py: Python<'py>,
    values: impl ExactSizeIterator<Item = f64>,
) -> PyResult<Bound<'py, PyByteArray>> {
    PyByteArray::new_with(py, values.len() * size_of::<f64>(), |out| {
        for (to, v) in out.chunks_exact_mut(size_of::<f64>()).zip(values) {
            to.copy_from_slice(&v.to_ne_bytes());
        }
        Ok(())
    })
}

fn complex_bytes<'py>(py: Python<'py>, values: &[Complex64]) -> PyResult<Bound<'py, PyByteArray>> {
    let parts: Vec<f64> = values.iter().flat_map(|v| [v.re, v.im]).collect();
    float_bytes(py, parts.into_iter())
}

/// One branch per entry, counted from 0 and checked against the network.
fn branch_list(net: &Network, branches: Vec<usize>) -> PyResult<Vec<BranchId>> {
    let sets = branch_sets(net, vec![branches])?;
    Ok(sets.into_iter().flatten().collect())
}

/// Branch sets counted from 0, checked against the network.
fn branch_sets(net: &Network, sets: Vec<Vec<usize>>) -> PyResult<Vec<Vec<BranchId>>> {
    let n = net.branches().len();
    if let Some(k) = sets.iter().flatten().find(|&&k| k >= n) {
        return Err(PyValueError::new_err(format!(
            "no branch {k}: the network has {n} branches, counted from 0"
        )));
    }
    Ok(sets
        .into_iter()
        .map(|set| set.into_iter().map(BranchId::new).collect())
        .collect())
}

/// An outage as Python gives it: name, branches, generators.
type OutageEntry = (Option<String>, Vec<usize>, Vec<usize>);

fn named_outages(net: &Network, entries: Vec<OutageEntry>) -> PyResult<Vec<NamedOutage>> {
    let n = net.generators().len();
    entries
        .into_iter()
        .map(|(name, branches, generators)| {
            if let Some(k) = generators.iter().find(|&&k| k >= n) {
                return Err(PyValueError::new_err(format!(
                    "no generator {k}: the network has {n} generators, counted from 0"
                )));
            }
            Ok(NamedOutage {
                name,
                outage: Outage {
                    branches: branch_list(net, branches)?,
                    generators: generators.into_iter().map(GenId::new).collect(),
                },
            })
        })
        .collect()
}

fn initialization(flat_start: bool) -> Initialization {
    if flat_start {
        Initialization::Flat
    } else {
        Initialization::CaseData
    }
}

/// Row-major `f64` table from the bytes of a C-contiguous NumPy array, divided
/// by `scale`.
fn table(
    bytes: Option<&[u8]>,
    rows: usize,
    width: usize,
    scale: f64,
) -> PyResult<Option<Vec<f64>>> {
    let Some(bytes) = bytes else { return Ok(None) };
    if bytes.len() != rows * width * size_of::<f64>() {
        return Err(PyValueError::new_err("table size does not match"));
    }
    Ok(Some(
        bytes
            .chunks_exact(size_of::<f64>())
            .map(|b| f64::from_ne_bytes(b.try_into().expect("eight bytes")) / scale)
            .collect(),
    ))
}

/// Result tables of a batch: one row per variant, NaN without a solution.
struct Collector<'a> {
    net: &'a Network,
    statuses: Vec<&'static str>,
    iterations: Vec<usize>,
    /// Name, width and values of the requested tables.
    tables: Vec<(String, usize, Vec<f64>)>,
}

impl<'a> Collector<'a> {
    fn new(net: &'a Network, count: usize, outputs: Vec<String>) -> PyResult<Self> {
        let tables = outputs
            .into_iter()
            .map(|name| {
                let width = match name.as_str() {
                    "vm_pu" | "va_deg" => net.buses().len(),
                    "generator_p_mw" | "generator_q_mvar" => net.generators().len(),
                    "loading_percent" | "p_from_mw" | "q_from_mvar" | "p_to_mw" | "q_to_mvar" => {
                        net.branches().len()
                    }
                    _ => return Err(PyValueError::new_err(format!("unknown output {name:?}"))),
                };
                Ok((name, width, vec![f64::NAN; count * width]))
            })
            .collect::<PyResult<_>>()?;
        Ok(Self {
            net,
            statuses: vec![""; count],
            iterations: vec![0; count],
            tables,
        })
    }

    /// Stores a result; the branches `out` were out of service for it.
    fn put(
        &mut self,
        row: usize,
        out: &[BranchId],
        result: Result<PowerFlowSolution, PowerFlowError>,
    ) {
        let sol = match result {
            Ok(sol) => sol,
            Err(e) => {
                self.statuses[row] = results::error_status(&e);
                return;
            }
        };
        self.statuses[row] = "converged";
        self.iterations[row] = sol.convergence.iterations;
        let (net, base) = (self.net, self.net.base_mva());
        for (name, width, values) in &mut self.tables {
            let cells = &mut values[row * *width..(row + 1) * *width];
            for (k, x) in cells.iter_mut().enumerate() {
                *x = match name.as_str() {
                    "vm_pu" => sol.vm_pu[k],
                    "va_deg" => sol.va_rad[k].to_degrees(),
                    "generator_p_mw" => sol.gen_p_pu[k] * base,
                    "generator_q_mvar" => sol.gen_q_pu[k] * base,
                    "p_from_mw" => sol.branch_flows[k].p_from_pu * base,
                    "q_from_mvar" => sol.branch_flows[k].q_from_pu * base,
                    "p_to_mw" => sol.branch_flows[k].p_to_pu * base,
                    "q_to_mvar" => sol.branch_flows[k].q_to_pu * base,
                    _ if out.iter().any(|b| b.index() == k) => f64::NAN,
                    _ => results::branch_loading_percent(net, &sol, k).unwrap_or(f64::NAN),
                };
            }
        }
    }

    /// `(statuses, iterations, {output: (width, bytes)})`
    fn finish(self, py: Python<'_>) -> PyResult<BatchTables<'_>> {
        let tables = PyDict::new(py);
        for (name, width, values) in self.tables {
            let bytes = PyByteArray::new_with(py, values.len() * size_of::<f64>(), |out| {
                for (b, x) in out.chunks_exact_mut(size_of::<f64>()).zip(&values) {
                    b.copy_from_slice(&x.to_ne_bytes());
                }
                Ok(())
            })?;
            tables.set_item(name, (width, bytes))?;
        }
        Ok((self.statuses, self.iterations, tables))
    }
}

type BatchTables<'py> = (Vec<&'static str>, Vec<usize>, Bound<'py, PyDict>);

/// A parsed, immutable network.
#[pyclass(frozen, module = "openflux._openflux")]
struct NativeNetwork {
    net: Network,
    /// What the file it was read from holds and `net` does not.
    #[pyo3(get)]
    notes: Vec<String>,
}

impl From<Network> for NativeNetwork {
    fn from(net: Network) -> Self {
        let notes = Vec::new();
        Self { net, notes }
    }
}

impl From<Import> for NativeNetwork {
    fn from(import: Import) -> Self {
        Self {
            net: import.network,
            notes: import.notes,
        }
    }
}

#[pymethods]
impl NativeNetwork {
    /// Reads a `.m` (MATPOWER), `.raw` (PSS/E) or `.json` (`openflux.network`) file.
    #[staticmethod]
    fn from_file(py: Python<'_>, path: PathBuf) -> PyResult<Self> {
        let import = py.detach(|| import_network(&path)).map_err(to_py)?;
        Ok(import.into())
    }

    /// Parses an `openflux.network` document.
    #[staticmethod]
    fn from_json(text: &str) -> PyResult<Self> {
        Ok(json::from_json_str(text).map_err(to_py)?.into())
    }

    /// Parses the text of a MATPOWER case.
    #[staticmethod]
    fn from_matpower(text: &str, name: &str) -> PyResult<Self> {
        let net = matpower::parse(text)
            .and_then(|case| case.to_network(name))
            .map_err(to_py)?;
        Ok(net.into())
    }

    /// Parses the text of a PSS/E RAW file.
    #[staticmethod]
    fn from_psse(text: &str, name: &str) -> PyResult<Self> {
        let import = psse::parse(text)
            .and_then(|case| case.to_import(name))
            .map_err(to_py)?;
        Ok(import.into())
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

    /// MATPOWER case text, and what that format could not hold.
    fn to_matpower(&self, comment: &str) -> (String, Vec<String>) {
        to_matpower(&self.net, comment)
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
        let method = parse_method(method)?;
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

    /// The network with balanced generation, and the `openflux.balance-result`
    /// document as JSON text. The network is `None` if that failed.
    fn balance(
        &self,
        py: Python<'_>,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> PyResult<(Option<Self>, String)> {
        check_tolerance(tolerance_pu)?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        let (doc, result) = py.detach(|| run_balance(&self.net, &options));
        Ok((result.ok().map(|b| b.network.into()), doc.to_string()))
    }

    /// Many power flows with other set points; tables are bytes of row-major
    /// `f64` arrays in MW and MVAr.
    #[allow(clippy::too_many_arguments)]
    fn solve_scenarios<'py>(
        &self,
        py: Python<'py>,
        count: usize,
        load_p_mw: Option<&[u8]>,
        load_q_mvar: Option<&[u8]>,
        generator_p_mw: Option<&[u8]>,
        outputs: Vec<String>,
        threads: usize,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> PyResult<BatchTables<'py>> {
        check_tolerance(tolerance_pu)?;
        let (net, base) = (&self.net, self.net.base_mva());
        let scenarios = Scenarios {
            count,
            load_p_pu: table(load_p_mw, count, net.loads().len(), base)?,
            load_q_pu: table(load_q_mvar, count, net.loads().len(), base)?,
            gen_p_pu: table(generator_p_mw, count, net.generators().len(), base)?,
        };
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        let mut out = Collector::new(net, count, outputs)?;
        py.detach(|| {
            solve_scenarios(net, &scenarios, &options, threads, |i, r| {
                out.put(i, &[], r)
            })
        })
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
        out.finish(py)
    }

    /// One power flow per set of branches (0-based) taken out of service.
    #[allow(clippy::too_many_arguments)]
    fn solve_outages<'py>(
        &self,
        py: Python<'py>,
        outages: Vec<Vec<usize>>,
        outputs: Vec<String>,
        threads: usize,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> PyResult<BatchTables<'py>> {
        check_tolerance(tolerance_pu)?;
        let net = &self.net;
        let outages = branch_sets(net, outages)?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        let mut out = Collector::new(net, outages.len(), outputs)?;
        py.detach(|| {
            solve_outages(net, &outages, &options, threads, |i, r| {
                out.put(i, &outages[i], r)
            })
        });
        out.finish(py)
    }

    /// `openflux.screening-result` document as JSON text, and the positions of
    /// its rows from the most to the least severe.
    #[allow(clippy::too_many_arguments)]
    fn screen(
        &self,
        py: Python<'_>,
        outages: &str,
        list: Option<Vec<OutageEntry>>,
        lost_generation: &str,
        method: &str,
        threads: usize,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
        overload_percent: f64,
    ) -> PyResult<(String, Vec<usize>)> {
        check_tolerance(tolerance_pu)?;
        check_overload_percent(overload_percent).map_err(PyValueError::new_err)?;
        let method = parse_method(method)?;
        let set = match list {
            Some(list) => OutageSet::List(named_outages(&self.net, list)?),
            None => {
                OutageSet::from_json(&outages.into(), &self.net).map_err(PyValueError::new_err)?
            }
        };
        let rules = Rules {
            overload_percent,
            lost_generation: LostGeneration::from_name(lost_generation)
                .map_err(PyValueError::new_err)?,
        };
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        Ok(py.detach(|| {
            let (doc, result) = run_screening(&self.net, &set, rules, method, &options, threads);
            let order = result.map_or(Vec::new(), |s| s.by_severity());
            (doc.to_string(), order)
        }))
    }

    /// `openflux.series-result` document as JSON text, and the positions of its
    /// steps from the most to the least severe. `profile` is CSV text.
    #[allow(clippy::too_many_arguments)]
    fn solve_profile(
        &self,
        py: Python<'_>,
        profile: &str,
        generation_follows_load: bool,
        threads: usize,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> PyResult<(String, Vec<usize>)> {
        check_tolerance(tolerance_pu)?;
        let options = SeriesOptions {
            generation_follows_load,
            range: (0, None),
            solver: AcOptions {
                tolerance_pu,
                max_iterations,
                initialization: initialization(flat_start),
                enforce_q_limits,
            },
            threads,
        };
        let profile = Profile::parse(profile).map_err(to_py)?;
        let (doc, result) = py.detach(|| run_series(&self.net, &profile, &options));
        match result {
            Err(SeriesError::Profile(message)) => Err(PyValueError::new_err(message)),
            Err(SeriesError::Network(_)) => Ok((doc.to_string(), Vec::new())),
            Ok(series) => Ok((doc.to_string(), series.by_severity())),
        }
    }

    /// The network with the set points of one step (0-based) of a profile.
    fn network_at(
        &self,
        profile: &str,
        step: usize,
        generation_follows_load: bool,
    ) -> PyResult<Self> {
        let profile = Profile::parse(profile).map_err(to_py)?;
        let net = network_at(&self.net, &profile, step, generation_follows_load)
            .map_err(|e| PyValueError::new_err(e.to_string()))?;
        Ok(Self {
            net,
            notes: self.notes.clone(),
        })
    }

    /// Power transfer distribution factors, one row per entry of `branches`.
    fn ptdf<'py>(
        &self,
        py: Python<'py>,
        branches: Vec<usize>,
        threads: usize,
    ) -> PyResult<Bound<'py, PyByteArray>> {
        let branches = branch_list(&self.net, branches)?;
        let table = py
            .detach(|| openflux_solver::ptdf(&self.net, &branches, threads))
            .map_err(solver_error)?;
        float_bytes(py, table.into_iter())
    }

    /// Line outage distribution factors, one column per entry of `outages`.
    fn lodf<'py>(
        &self,
        py: Python<'py>,
        outages: Vec<usize>,
        threads: usize,
    ) -> PyResult<Bound<'py, PyByteArray>> {
        let outages = branch_list(&self.net, outages)?;
        let table = py
            .detach(|| openflux_solver::lodf(&self.net, &outages, threads))
            .map_err(solver_error)?;
        float_bytes(py, table.into_iter())
    }

    /// Positions of the buses that are PV or PQ, slack, and isolated.
    fn bus_roles(&self) -> PyResult<(Vec<usize>, Vec<usize>, Vec<usize>)> {
        let (partition, _) = checked_partition(&self.net).map_err(solver_error)?;
        let isolated = (0..partition.kinds.len())
            .filter(|&i| partition.kinds[i] == BusKind::Isolated)
            .collect();
        Ok((partition.pvpq, partition.slack, isolated))
    }

    /// Rows, columns and values of `Ybus`; from and to bus of every branch, and its
    /// `y_ff`, `y_ft`, `y_tf`, `y_tt`.
    #[allow(clippy::type_complexity)]
    fn admittance<'py>(
        &self,
        py: Python<'py>,
    ) -> PyResult<(
        Vec<usize>,
        Vec<usize>,
        Bound<'py, PyByteArray>,
        Vec<usize>,
        Bound<'py, PyByteArray>,
    )> {
        checked_partition(&self.net).map_err(solver_error)?;
        let y = Ybus::build(&self.net);
        let m = &y.matrix;
        let rows = (0..m.nrows())
            .flat_map(|i| m.row_range(i).map(move |_| i))
            .collect();
        let columns = (0..m.nnz()).map(|p| m.col(p)).collect();
        let ends = y.branches.iter().flat_map(|b| [b.from, b.to]).collect();
        let entries: Vec<Complex64> = y
            .branches
            .iter()
            .flat_map(|b| [b.yff, b.yft, b.ytf, b.ytt])
            .collect();
        Ok((
            rows,
            columns,
            complex_bytes(py, m.values())?,
            ends,
            complex_bytes(py, &entries)?,
        ))
    }

    /// Rows, columns and values of the Jacobian at the given voltages, and the
    /// buses whose angle and whose magnitude are unknown.
    #[allow(clippy::type_complexity)]
    fn jacobian<'py>(
        &self,
        py: Python<'py>,
        vm_pu: Vec<f64>,
        va_rad: Vec<f64>,
    ) -> PyResult<(
        Vec<usize>,
        Vec<usize>,
        Bound<'py, PyByteArray>,
        Vec<usize>,
        Vec<usize>,
    )> {
        let n = self.net.buses().len();
        if vm_pu.len() != n || va_rad.len() != n {
            return Err(PyValueError::new_err("one voltage per bus is needed"));
        }
        let v: Vec<Complex64> = vm_pu
            .iter()
            .zip(&va_rad)
            .map(|(m, a)| Complex64::from_polar(*m, *a))
            .collect();
        let ac = AcPowerFlow::new(&self.net).map_err(solver_error)?;
        let (coordinates, values) = ac.jacobian(&v);
        let (rows, columns) = coordinates.iter().copied().unzip();
        let (angle, magnitude) = ac.unknowns();
        Ok((
            rows,
            columns,
            float_bytes(py, values.into_iter())?,
            angle.to_vec(),
            magnitude.to_vec(),
        ))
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
