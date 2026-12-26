//! # openflux-python
//!
//! Native half of the `openflux` Python package (`openflux._openflux`). Like
//! the WebAssembly binding it is deliberately thin: it owns a parsed network
//! and returns the JSON documents of [`openflux_io`]. The Python half in
//! `python/openflux/` turns them into dictionaries and NumPy arrays. Solves
//! release the interpreter lock, so threads run in parallel.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

use pyo3::types::{PyByteArray, PyDict};

use num_complex::Complex64;
use openflux_core::{BranchId, BusId, BusKind, GenId, Network};
use openflux_io::balance::run_balance;
use openflux_io::capacity;
use openflux_io::matpower_writer::to_matpower;
use openflux_io::psse_writer::to_psse;
use openflux_io::results::{BranchRow, BusRow, GeneratorRow};
use openflux_io::screening::{
    Loading, LostGeneration, NamedOutage, OutageRow, OutageSet, Rating, Rules, ScenarioScreening,
    check_overload_percent, run_screening, screen_scenarios,
};
use openflux_io::series::{Profile, SeriesError, SeriesOptions, network_at, run_series};
use openflux_io::{
    Import, IoError, api, continuation, diagnosis, examples, json, matpower, psse, results,
};
use openflux_solver::batch::{
    BranchChoice, BranchParameters, Outage, Scenarios, screen_outages, solve_scenarios,
};
use openflux_solver::interrupt::interruptible;
use openflux_solver::problem::checked_partition;
use openflux_solver::ybus::Ybus;
use openflux_solver::{
    AcOptions, AcPowerFlow, CpfOptions, Initialization, Method, PowerFlowError, PowerFlowSolution,
    solve_dc,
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

/// Runs `work` without the interpreter lock, and gives up when Python has a signal, such as Ctrl-C.
fn watched<T: Send>(py: Python<'_>, work: impl FnOnce() -> T + Send) -> PyResult<T> {
    let raised = Arc::new(Mutex::new(None));
    let error = raised.clone();
    let signal = move || {
        let found = Python::attach(|py| py.check_signals()).err();
        let stop = found.is_some();
        *error.lock().unwrap() = found;
        stop
    };
    let result = py.detach(|| interruptible(signal, work));
    result.ok_or_else(|| {
        let error = raised.lock().unwrap().take();
        error.expect("work stops only for an error")
    })
}

/// The bytes of a table, for `numpy.frombuffer`.
fn float_bytes<'py>(
    py: Python<'py>,
    values: impl ExactSizeIterator<Item = f64>,
) -> PyResult<Bound<'py, PyByteArray>> {
    word_bytes(py, values.map(f64::to_ne_bytes))
}

fn int_bytes<'py>(
    py: Python<'py>,
    values: impl ExactSizeIterator<Item = u64>,
) -> PyResult<Bound<'py, PyByteArray>> {
    word_bytes(py, values.map(u64::to_ne_bytes))
}

fn word_bytes<'py>(
    py: Python<'py>,
    words: impl ExactSizeIterator<Item = [u8; 8]>,
) -> PyResult<Bound<'py, PyByteArray>> {
    PyByteArray::new_with(py, words.len() * 8, |out| {
        for (to, word) in out.chunks_exact_mut(8).zip(words) {
            to.copy_from_slice(&word);
        }
        Ok(())
    })
}

fn bool_bytes<'py>(
    py: Python<'py>,
    values: impl ExactSizeIterator<Item = bool>,
) -> PyResult<Bound<'py, PyByteArray>> {
    let bytes: Vec<u8> = values.map(u8::from).collect();
    Ok(PyByteArray::new(py, &bytes))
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

/// The outages of a list, or those that a name such as `"branches"` stands for.
fn outage_set(net: &Network, name: &str, list: Option<Vec<OutageEntry>>) -> PyResult<OutageSet> {
    match list {
        Some(list) => Ok(OutageSet::List(named_outages(net, list)?)),
        None => OutageSet::from_json(&name.into(), net).map_err(PyValueError::new_err),
    }
}

fn rules(
    net: &Network,
    overload_percent: f64,
    (loading, outage_rating): (&str, &str),
    lost_generation: &str,
) -> PyResult<Rules> {
    check_overload_percent(overload_percent).map_err(PyValueError::new_err)?;
    let lost_generation =
        LostGeneration::from_name(lost_generation).map_err(PyValueError::new_err)?;
    Ok(Rules {
        overload_percent,
        lost_generation,
        loading: Loading::from_name(loading).map_err(PyValueError::new_err)?,
        outage_rating: Rating::from_name(outage_rating, net).map_err(PyValueError::new_err)?,
    })
}

/// A study of connection capacities: what to connect, the outages (a name, or a
/// list instead) and what counts as an overload.
fn capacity_study(
    net: &Network,
    (direction, buses, q_per_p, max_mw, balance): (&str, Option<Vec<u64>>, f64, Option<f64>, &str),
    (outages, list): (&str, Option<Vec<OutageEntry>>),
    (overload_percent, loading, outage_rating): (f64, &str, &str),
) -> PyResult<capacity::Study> {
    let none = list.is_none() && outages == "none";
    let study = capacity::Study {
        direction: capacity::Direction::from_name(direction).map_err(PyValueError::new_err)?,
        q_per_p,
        max_mw,
        buses,
        balance: capacity::Balance::from_name(balance).map_err(PyValueError::new_err)?,
        outages: if none {
            None
        } else {
            Some(outage_set(net, outages, list)?)
        },
        overload_percent,
        loading: Loading::from_name(loading).map_err(PyValueError::new_err)?,
        outage_rating: Rating::from_name(outage_rating, net).map_err(PyValueError::new_err)?,
    };
    capacity::check(&study, net).map_err(PyValueError::new_err)?;
    Ok(study)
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

/// Set points of `count` scenarios from tables in MW, MVAr and per unit.
#[allow(clippy::too_many_arguments)]
fn scenarios(
    net: &Network,
    count: usize,
    load_p_mw: Option<&[u8]>,
    load_q_mvar: Option<&[u8]>,
    generator_p_mw: Option<&[u8]>,
    generator_vm_pu: Option<&[u8]>,
    branches: Option<BranchRows>,
) -> PyResult<Scenarios> {
    let base = net.base_mva();
    Ok(Scenarios {
        count,
        load_p_pu: table(load_p_mw, count, net.loads().len(), base)?,
        load_q_pu: table(load_q_mvar, count, net.loads().len(), base)?,
        gen_p_pu: table(generator_p_mw, count, net.generators().len(), base)?,
        gen_vm_pu: table(generator_vm_pu, count, net.generators().len(), 1.0)?,
        branches: branches.map(|b| branch_choice(net, count, b)).transpose()?,
    })
}

/// Branches (0-based) with the parameters to choose from: r, x, b, tap ratio, phase shift
/// in degrees, and the conductance and susceptance added at both ends; and the
/// choice in every scenario.
type BranchRows = (Vec<(usize, Vec<[f64; 10]>)>, Vec<usize>);

fn branch_choice(net: &Network, count: usize, rows: BranchRows) -> PyResult<BranchChoice> {
    let (rows, chosen) = rows;
    if chosen.len() != count * rows.len() {
        return Err(PyValueError::new_err("table size does not match"));
    }
    let width = rows.len();
    let mut options = Vec::with_capacity(width);
    for (k, (branch, values)) in rows.into_iter().enumerate() {
        if branch >= net.branches().len() {
            return Err(PyValueError::new_err(format!("no branch {branch}")));
        }
        let own = net.branches()[branch].in_service;
        let wrong = |v: &[f64; 10]| {
            v.iter().any(|x| !x.is_finite()) || v[0].hypot(v[1]) == 0.0 || v[3] <= 0.0
        };
        let mut choices = chosen.iter().skip(k).step_by(width);
        if values.iter().any(wrong) || choices.any(|&c| c >= values.len()) {
            return Err(PyValueError::new_err(format!(
                "branch {branch} has parameters that are not valid"
            )));
        }
        let parameters = values.into_iter().map(|v| BranchParameters {
            r_pu: v[0],
            x_pu: v[1],
            b_pu: v[2],
            tap_ratio: v[3],
            phase_shift_rad: v[4].to_radians(),
            y_from_pu: Complex64::new(v[5], v[6]),
            y_to_pu: Complex64::new(v[7], v[8]),
            in_service: own && v[9] != 0.0,
        });
        options.push((BranchId::new(branch), parameters.collect()));
    }
    Ok(BranchChoice { options, chosen })
}

/// `{name: (width, bytes)}`, the bytes being a row-major `f64` table.
fn table_dict(
    py: Python<'_>,
    tables: Vec<(String, usize, Vec<f64>)>,
) -> PyResult<Bound<'_, PyDict>> {
    let out = PyDict::new(py);
    for (name, width, values) in tables {
        out.set_item(name, (width, float_bytes(py, values.into_iter())?))?;
    }
    Ok(out)
}

/// Result tables of a batch: one row per variant, NaN without a solution.
struct Collector {
    statuses: Vec<&'static str>,
    iterations: Vec<usize>,
    /// Name, width and values of the requested tables.
    tables: Vec<(String, usize, Vec<f64>)>,
    /// What `loading_percent` is measured by.
    loading: Loading,
}

/// What a batch keeps of one variant.
struct Row {
    status: &'static str,
    iterations: usize,
    /// The values of every requested table; empty without a solution.
    cells: Vec<Vec<f64>>,
    lost_load_mw: f64,
}

impl Collector {
    fn new(net: &Network, count: usize, outputs: Vec<String>, loading: &str) -> PyResult<Self> {
        let tables = outputs
            .into_iter()
            .map(|name| {
                let width = match name.as_str() {
                    "vm_pu" | "va_deg" => net.buses().len(),
                    "generator_p_mw" | "generator_q_mvar" => net.generators().len(),
                    "loading_percent" | "p_from_mw" | "q_from_mvar" | "p_to_mw" | "q_to_mvar" => {
                        net.branches().len()
                    }
                    _ => {
                        return Err(PyValueError::new_err(format!(
                            "unknown output {name:?}; choose from vm_pu, va_deg, loading_percent, \
                             p_from_mw, q_from_mvar, p_to_mw, q_to_mvar, generator_p_mw and \
                             generator_q_mvar"
                        )));
                    }
                };
                Ok((name, width, vec![f64::NAN; count * width]))
            })
            .collect::<PyResult<_>>()?;
        Ok(Self {
            statuses: vec![""; count],
            iterations: vec![0; count],
            tables,
            loading: Loading::from_name(loading).map_err(PyValueError::new_err)?,
        })
    }

    /// The requested values of a solution of `net`, in which everything that is
    /// out for this variant is out of service.
    fn row(&self, net: &Network, result: Result<PowerFlowSolution, PowerFlowError>) -> Row {
        let mut row = Row {
            status: "converged",
            iterations: 0,
            cells: Vec::new(),
            lost_load_mw: 0.0,
        };
        let sol = match result {
            Ok(sol) => sol,
            Err(e) => {
                row.status = results::error_status(&e);
                return row;
            }
        };
        row.iterations = sol.convergence.iterations;
        let base = net.base_mva();
        let supplied = |k: usize, value: f64| match sol.bus_kinds[k] {
            BusKind::Isolated => f64::NAN,
            _ => value,
        };
        let values = |(name, width, _): &(String, usize, Vec<f64>)| {
            (0..*width)
                .map(|k| match name.as_str() {
                    "vm_pu" => supplied(k, sol.vm_pu[k]),
                    "va_deg" => supplied(k, sol.va_rad[k].to_degrees()),
                    "generator_p_mw" => sol.gen_p_pu[k] * base,
                    "generator_q_mvar" => sol.gen_q_pu[k] * base,
                    "p_from_mw" => sol.branch_flows[k].p_from_pu * base,
                    "q_from_mvar" => sol.branch_flows[k].q_from_pu * base,
                    "p_to_mw" => sol.branch_flows[k].p_to_pu * base,
                    "q_to_mvar" => sol.branch_flows[k].q_to_pu * base,
                    _ => match self.loading {
                        Loading::Power => results::branch_loading_percent(net, &sol, k),
                        Loading::Current => results::branch_current_percent(net, &sol, k),
                    }
                    .unwrap_or(f64::NAN),
                })
                .collect()
        };
        row.cells = self.tables.iter().map(values).collect();
        row
    }

    fn put(&mut self, at: usize, row: Row) {
        self.statuses[at] = row.status;
        self.iterations[at] = row.iterations;
        for ((_, width, values), cells) in self.tables.iter_mut().zip(row.cells) {
            values[at * *width..(at + 1) * *width].copy_from_slice(&cells);
        }
    }

    /// `(statuses, iterations, {output: (width, bytes)})`
    fn finish(self, py: Python<'_>) -> PyResult<BatchTables<'_>> {
        Ok((self.statuses, self.iterations, table_dict(py, self.tables)?))
    }
}

/// Tables of a screening of many scenarios, one row per scenario.
struct ScreeningCollector {
    statuses: Vec<&'static str>,
    /// Name, width and values, in the order of [`Self::row`].
    tables: Vec<(String, usize, Vec<f64>)>,
}

impl ScreeningCollector {
    fn new(count: usize, outages: usize, branches: usize) -> Self {
        let tables = [
            ("base", 2),
            ("secure", outages),
            ("solved", outages),
            ("violations", outages),
            ("max_loading_percent", outages),
            ("max_loading_branch", outages),
            ("vm_min_pu", outages),
            ("vm_max_pu", outages),
            ("lost_load_mw", outages),
            ("missing_generation_mw", outages),
            ("worst_loading_percent", branches),
            ("worst_outage", branches),
        ];
        Self {
            statuses: vec!["converged"; count],
            tables: tables
                .into_iter()
                .map(|(name, width)| (name.to_string(), width, vec![f64::NAN; count * width]))
                .collect(),
        }
    }

    /// The values of one scenario for every table. Positions count from 0, and
    /// -1 stands for none, or for the base case as the worst outage.
    fn row(result: &ScenarioScreening) -> [Vec<f64>; 12] {
        let nan = |v: Option<f64>| v.unwrap_or(f64::NAN);
        let position = |k: Option<usize>| k.map_or(-1.0, |k| k as f64);
        let base = &result.screening.base;
        let rows = &result.screening.outages;
        let of = |f: &dyn Fn(&OutageRow) -> f64| rows.iter().map(f).collect::<Vec<f64>>();
        let flag = |b: bool| f64::from(u8::from(b));
        let violations = base.overloads + base.voltage_violations.unwrap_or(0);
        [
            vec![nan(base.max_loading_percent), violations as f64],
            of(&|r| flag(r.secure)),
            of(&|r| flag(r.status == "converged")),
            of(&|r| r.violations() as f64),
            of(&|r| nan(r.limits.max_loading_percent)),
            of(&|r| position(r.limits.max_loading_branch.map(|k| k - 1))),
            of(&|r| nan(r.limits.vm_min_pu)),
            of(&|r| nan(r.limits.vm_max_pu)),
            of(&|r| r.lost_load_mw),
            of(&|r| r.missing_generation_mw),
            result.worst_loading.iter().map(|w| w.0).collect(),
            result.worst_loading.iter().map(|w| position(w.1)).collect(),
        ]
    }

    fn put(&mut self, at: usize, result: Result<ScenarioScreening, PowerFlowError>) {
        match result {
            Ok(result) => {
                for ((_, width, values), cells) in self.tables.iter_mut().zip(Self::row(&result)) {
                    values[at * *width..(at + 1) * *width].copy_from_slice(&cells);
                }
            }
            Err(e) => self.statuses[at] = results::error_status(&e),
        }
    }
}

/// Status per scenario, tables, and branches and generators of every outage.
type ScreeningTables<'py> = (
    Vec<&'static str>,
    Bound<'py, PyDict>,
    Vec<(Vec<usize>, Vec<usize>)>,
);

/// Status per scenario, tables, numbers of the buses (the columns), and branches and
/// generators of every outage.
type CapacityTables<'py> = (
    Vec<&'static str>,
    Bound<'py, PyDict>,
    Vec<u64>,
    Vec<(Vec<usize>, Vec<usize>)>,
);

/// The capacity of one bus as numbers: the power, what limits it (0 for nothing, 1 for a
/// loading, 2 for a voltage, 3 for the generators, 4 for no solution), at which branch (from
/// 0) or bus, and after which outage (from 0, or -1).
fn capacity_cells(row: &capacity::BusCapacity) -> [f64; 4] {
    let (kind, at) = match &row.limit {
        None => (0.0, -1.0),
        Some(capacity::Reason::Loading { branch }) => (1.0, *branch as f64 - 1.0),
        Some(capacity::Reason::Voltage { bus, .. }) => (2.0, *bus as f64),
        Some(capacity::Reason::Generation) => (3.0, -1.0),
        Some(capacity::Reason::NoSolution) => (4.0, -1.0),
    };
    let outage = row.outage.map_or(-1.0, |k| k as f64 - 1.0);
    [row.max_mw, kind, at, outage]
}

/// The element tables of a result as columns, for `numpy.frombuffer`.
fn result_tables<'py>(
    py: Python<'py>,
    buses: &[BusRow],
    generators: &[GeneratorRow],
    branches: &[BranchRow],
) -> PyResult<Bound<'py, PyDict>> {
    macro_rules! table {
        ($rows:ident, [$($name:ident: $bytes:ident),*]) => {{
            let columns = PyDict::new(py);
            $(columns.set_item(stringify!($name), $bytes(py, $rows.iter().map(|r| r.$name))?)?;)*
            columns
        }};
    }
    let tables = PyDict::new(py);
    let out = table!(buses, [id: int_bytes, vm_pu: float_bytes, va_deg: float_bytes,
        p_injection_mw: float_bytes, q_injection_mvar: float_bytes]);
    out.set_item("kind", buses.iter().map(|b| b.kind).collect::<Vec<_>>())?;
    tables.set_item("buses", out)?;
    let out = table!(generators, [bus: int_bytes, in_service: bool_bytes, p_mw: float_bytes,
        q_mvar: float_bytes]);
    tables.set_item("generators", out)?;
    let out = table!(branches, [from: int_bytes, to: int_bytes, in_service: bool_bytes,
        p_from_mw: float_bytes, q_from_mvar: float_bytes, p_to_mw: float_bytes,
        q_to_mvar: float_bytes, p_loss_mw: float_bytes, q_loss_mvar: float_bytes]);
    let loading = branches
        .iter()
        .map(|b| b.loading_percent.unwrap_or(f64::NAN));
    out.set_item("loading_percent", float_bytes(py, loading)?)?;
    tables.set_item("branches", out)?;
    Ok(tables)
}

type BatchTables<'py> = (Vec<&'static str>, Vec<usize>, Bound<'py, PyDict>);

/// A parsed, immutable network.
#[pyclass(frozen, module = "openflux._openflux")]
struct NativeNetwork {
    net: Network,
    /// What the file it was read from holds and `net` does not.
    #[pyo3(get)]
    notes: Vec<String>,
    /// Where the buses are, in the order of the network, if the file says so; y upwards.
    #[pyo3(get)]
    places: Option<Vec<[f64; 2]>>,
}

impl From<Network> for NativeNetwork {
    fn from(net: Network) -> Self {
        let notes = Vec::new();
        Self {
            net,
            notes,
            places: None,
        }
    }
}

impl From<Import> for NativeNetwork {
    fn from(import: Import) -> Self {
        Self {
            net: import.network,
            notes: import.notes,
            places: import.places,
        }
    }
}

#[pymethods]
impl NativeNetwork {
    /// Reads a `.m` (MATPOWER), `.raw` (PSS/E) or `.json` (`openflux.network` or pandapower) file, one in the IEEE CDF, or an
    /// example such as `example:ieee14`.
    #[staticmethod]
    fn from_file(py: Python<'_>, path: PathBuf) -> PyResult<Self> {
        let import = py.detach(|| examples::open(&path)).map_err(to_py)?;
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
        let import = matpower::parse(text)
            .and_then(|case| case.to_import(name))
            .map_err(to_py)?;
        Ok(import.into())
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

    /// Text of a PSS/E RAW file of version 33, and what that format could not hold.
    fn to_psse(&self, comment: &str) -> PyResult<(String, Vec<String>)> {
        to_psse(&self.net, comment).map_err(to_py)
    }

    /// `openflux.check-report` document as JSON text.
    fn check(&self, py: Python<'_>) -> String {
        py.detach(|| results::check_to_json(&self.net).to_string())
    }

    /// `openflux.diagnosis` document as JSON text.
    fn diagnose(
        &self,
        py: Python<'_>,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> PyResult<String> {
        check_tolerance(tolerance_pu)?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        watched(py, || {
            diagnosis::run_diagnosis(&self.net, &options).0.to_string()
        })
    }

    /// `openflux.powerflow-result` document as JSON text.
    fn solve<'py>(
        &self,
        py: Python<'py>,
        method: &str,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> PyResult<(String, Option<Bound<'py, PyDict>>)> {
        check_tolerance(tolerance_pu)?;
        let method = parse_method(method)?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        let (head, rows) = watched(py, || {
            let (head, result) = api::run_powerflow_head(&self.net, method, &options);
            let rows = result.ok().map(|sol| {
                (
                    results::bus_rows(&self.net, &sol),
                    results::generator_rows(&self.net, &sol),
                    results::branch_rows(&self.net, &sol),
                )
            });
            (head.to_string(), rows)
        })?;
        let tables = rows.map(|(b, g, l)| result_tables(py, &b, &g, &l));
        Ok((head, tables.transpose()?))
    }

    /// This network with the angles of the DC power flow to start from, or as it is if that has
    /// no solution.
    fn with_dc_angles(&self, py: Python<'_>) -> Self {
        py.detach(|| {
            let mut net = self.net.clone();
            if let Ok(sol) = solve_dc(&net) {
                for (i, va) in sol.va_rad.into_iter().enumerate() {
                    net.update_bus(BusId::new(i), |b| b.va_init_rad = va);
                }
            }
            net.into()
        })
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
        let (doc, result) = watched(py, || run_balance(&self.net, &options))?;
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
        generator_vm_pu: Option<&[u8]>,
        branches: Option<BranchRows>,
        outputs: Vec<String>,
        threads: usize,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
        loading: &str,
    ) -> PyResult<BatchTables<'py>> {
        check_tolerance(tolerance_pu)?;
        let net = &self.net;
        let scenarios = scenarios(
            net,
            count,
            load_p_mw,
            load_q_mvar,
            generator_p_mw,
            generator_vm_pu,
            branches,
        )?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        let mut out = Collector::new(net, count, outputs, loading)?;
        watched(py, || {
            // A branch that is out in a scenario has no loading there.
            let mut own = net.clone();
            solve_scenarios(net, &scenarios, &options, threads, |i, r| {
                if let Some(b) = &scenarios.branches {
                    for ((id, options), &k) in b.options.iter().zip(b.row(i)) {
                        own.branch_mut(*id).in_service = options[k].in_service;
                    }
                }
                out.put(i, out.row(&own, r))
            })
        })?
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
        out.finish(py)
    }

    /// One power flow per set of branches (0-based) taken out of service, and the
    /// load (MW) that each cuts off.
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
        loading: &str,
    ) -> PyResult<(BatchTables<'py>, Vec<f64>)> {
        check_tolerance(tolerance_pu)?;
        let net = &self.net;
        let outages: Vec<Outage> = branch_sets(net, outages)?
            .into_iter()
            .map(Outage::from)
            .collect();
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        let mut out = Collector::new(net, outages.len(), outputs, loading)?;
        let rows = watched(py, || {
            let method = Method::AcNewtonRaphson;
            screen_outages(net, &outages, None, method, &options, threads, |case| {
                let mut row = out.row(case.network, case.result);
                row.lost_load_mw = case.lost_load_pu * net.base_mva();
                row
            })
        })?;
        let lost = rows.iter().map(|r| r.lost_load_mw).collect();
        for (i, row) in rows.into_iter().enumerate() {
            out.put(i, row);
        }
        Ok((out.finish(py)?, lost))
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
        loading: &str,
        outage_rating: &str,
    ) -> PyResult<(String, Vec<usize>)> {
        check_tolerance(tolerance_pu)?;
        let method = parse_method(method)?;
        let set = outage_set(&self.net, outages, list)?;
        let rating = (loading, outage_rating);
        let rules = rules(&self.net, overload_percent, rating, lost_generation)?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        watched(py, || {
            let (doc, result) = run_screening(&self.net, &set, rules, method, &options, threads);
            let order = result.map_or(Vec::new(), |s| s.by_severity());
            (doc.to_string(), order)
        })
    }

    /// `openflux.capacity-result` document as JSON text.
    #[allow(clippy::too_many_arguments)]
    fn capacity(
        &self,
        py: Python<'_>,
        direction: &str,
        buses: Option<Vec<u64>>,
        q_per_p: f64,
        max_mw: Option<f64>,
        balance: &str,
        outages: &str,
        list: Option<Vec<OutageEntry>>,
        overload_percent: f64,
        loading: &str,
        outage_rating: &str,
        threads: usize,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> PyResult<String> {
        check_tolerance(tolerance_pu)?;
        let study = capacity_study(
            &self.net,
            (direction, buses, q_per_p, max_mw, balance),
            (outages, list),
            (overload_percent, loading, outage_rating),
        )?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        watched(py, || {
            let (doc, _) = capacity::run_capacity(&self.net, &study, &options, threads);
            doc.to_string()
        })
    }

    /// The study of [`Self::capacity`] in every scenario of [`Self::solve_scenarios`].
    #[allow(clippy::too_many_arguments)]
    fn capacity_scenarios<'py>(
        &self,
        py: Python<'py>,
        count: usize,
        load_p_mw: Option<&[u8]>,
        load_q_mvar: Option<&[u8]>,
        generator_p_mw: Option<&[u8]>,
        generator_vm_pu: Option<&[u8]>,
        branches: Option<BranchRows>,
        direction: &str,
        buses: Option<Vec<u64>>,
        q_per_p: f64,
        max_mw: Option<f64>,
        balance: &str,
        outages: &str,
        list: Option<Vec<OutageEntry>>,
        overload_percent: f64,
        loading: &str,
        outage_rating: &str,
        threads: usize,
        tolerance_pu: f64,
        max_iterations: usize,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> PyResult<CapacityTables<'py>> {
        check_tolerance(tolerance_pu)?;
        let net = &self.net;
        let study = capacity_study(
            net,
            (direction, buses, q_per_p, max_mw, balance),
            (outages, list),
            (overload_percent, loading, outage_rating),
        )?;
        let scenarios = scenarios(
            net,
            count,
            load_p_mw,
            load_q_mvar,
            generator_p_mw,
            generator_vm_pu,
            branches,
        )?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        let mut rows: Vec<Result<Vec<[f64; 4]>, &'static str>> = vec![Err(""); count];
        let buses = watched(py, || {
            capacity::capacity_scenarios(net, &scenarios, &study, &options, threads, |i, r| {
                rows[i] = match r {
                    Ok(c) => Ok(c.buses.iter().map(capacity_cells).collect()),
                    Err(e) => Err(results::error_status(&e)),
                };
            })
        })?;
        let statuses = rows
            .iter()
            .map(|r| r.as_ref().err().copied().unwrap_or("converged"));
        let statuses = statuses.collect();
        let tables = ["max_mw", "kind", "at", "outage"].into_iter().enumerate();
        let tables = tables.map(|(k, name)| {
            let values = rows.iter().flat_map(|row| match row {
                Ok(cells) => cells.iter().map(|c| c[k]).collect(),
                Err(_) => vec![f64::NAN; buses.len()],
            });
            (name.to_string(), buses.len(), values.collect())
        });
        let tables = table_dict(py, tables.collect())?;
        let entries = study
            .outages
            .as_ref()
            .map_or(Vec::new(), |set| set.outages(net));
        let entries = entries.iter().map(|o| {
            (
                o.branches.iter().map(|b| b.index()).collect(),
                o.generators.iter().map(|g| g.index()).collect(),
            )
        });
        Ok((statuses, tables, buses, entries.collect()))
    }

    /// The outages of [`Self::screen`] in every scenario of [`Self::solve_scenarios`].
    #[allow(clippy::too_many_arguments)]
    fn screen_scenarios<'py>(
        &self,
        py: Python<'py>,
        count: usize,
        load_p_mw: Option<&[u8]>,
        load_q_mvar: Option<&[u8]>,
        generator_p_mw: Option<&[u8]>,
        generator_vm_pu: Option<&[u8]>,
        branches: Option<BranchRows>,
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
        loading: &str,
        outage_rating: &str,
    ) -> PyResult<ScreeningTables<'py>> {
        check_tolerance(tolerance_pu)?;
        let net = &self.net;
        let method = parse_method(method)?;
        let set = outage_set(net, outages, list)?;
        let rating = (loading, outage_rating);
        let rules = rules(net, overload_percent, rating, lost_generation)?;
        let scenarios = scenarios(
            net,
            count,
            load_p_mw,
            load_q_mvar,
            generator_p_mw,
            generator_vm_pu,
            branches,
        )?;
        let options = AcOptions {
            tolerance_pu,
            max_iterations,
            initialization: initialization(flat_start),
            enforce_q_limits,
        };
        let entries = set.outages(net);
        let mut out = ScreeningCollector::new(count, entries.len(), net.branches().len());
        watched(py, || {
            screen_scenarios(
                net,
                &scenarios,
                &set,
                rules,
                method,
                &options,
                threads,
                |i, r| out.put(i, r),
            );
        })?;
        let entries = entries.iter().map(|o| {
            (
                o.branches.iter().map(|b| b.index()).collect(),
                o.generators.iter().map(|g| g.index()).collect(),
            )
        });
        Ok((out.statuses, table_dict(py, out.tables)?, entries.collect()))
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
        let (doc, result) = watched(py, || run_series(&self.net, &profile, &options))?;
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
            places: None,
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
        let (coordinates, values) = ac.jacobian(&self.net, &v).map_err(solver_error)?;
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
        watched(py, || {
            continuation::run_continuation(&self.net, &options)
                .0
                .to_string()
        })
    }
}

#[pymodule]
fn _openflux(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add("__version__", env!("CARGO_PKG_VERSION"))?;
    m.add_class::<NativeNetwork>()
}
