//! Machine-readable power-flow results, `openflux.powerflow-result` version 0.
//!
//! A result document always has a `status`. Only `"converged"` documents carry
//! bus, generator and branch values; failures carry an `error` object instead,
//! so a consumer cannot mistake a failed solve for a solution.
//!
//! Units: MW, MVAr, MVA, per-unit voltage magnitudes, angles in degrees (not
//! wrapped; the slack angle is the reference). Elements are listed in network
//! order; `index` fields are 1-based positions in that order.

use serde::Serialize;
use serde_json::{Value, json};

use openflux_core::units::rad_to_deg;
use openflux_core::{BusKind, Issue, Network, missing_ratings, validate};
use openflux_solver::{PowerFlowError, PowerFlowSolution};

/// Format identifier.
pub const FORMAT: &str = "openflux.powerflow-result";
/// Current format version.
pub const VERSION: u32 = 0;

/// A row of `buses`.
#[derive(Serialize)]
pub struct BusRow {
    pub id: u64,
    pub kind: &'static str,
    pub vm_pu: f64,
    pub va_deg: f64,
    pub p_injection_mw: f64,
    pub q_injection_mvar: f64,
}

/// A row of `generators`.
#[derive(Serialize)]
pub struct GeneratorRow {
    pub index: usize,
    pub bus: u64,
    pub in_service: bool,
    pub p_mw: f64,
    pub q_mvar: f64,
}

/// A row of `branches`.
#[derive(Serialize)]
pub struct BranchRow {
    pub index: usize,
    pub from: u64,
    pub to: u64,
    pub in_service: bool,
    pub p_from_mw: f64,
    pub q_from_mvar: f64,
    pub p_to_mw: f64,
    pub q_to_mvar: f64,
    pub p_loss_mw: f64,
    pub q_loss_mvar: f64,
    /// `max(|S_from|, |S_to|) / rate_a`, in percent; absent without rating.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loading_percent: Option<f64>,
}

/// Stable name of a bus kind.
pub fn kind_str(kind: BusKind) -> &'static str {
    match kind {
        BusKind::Pq => "pq",
        BusKind::Pv => "pv",
        BusKind::Slack => "slack",
        BusKind::Isolated => "isolated",
    }
}

pub(crate) fn issues_json(issues: &[Issue]) -> Value {
    Value::Array(
        issues
            .iter()
            .map(|i| json!({"severity": format!("{:?}", i.severity).to_lowercase(), "code": i.code.as_str(), "message": i.message}))
            .collect(),
    )
}

/// Validates a network and returns the findings as an `openflux.check-report`
/// document, version 0.
pub fn check_to_json(net: &Network) -> Value {
    let mut report = validate(net);
    report.issues.extend(missing_ratings(net));
    json!({
        "format": "openflux.check-report",
        "version": 0,
        "case": net.name,
        "ok": !report.has_errors(),
        "buses": net.buses().len(),
        "branches": net.branches().len(),
        "generators": net.generators().len(),
        "loads": net.loads().len(),
        "shunts": net.shunts().len(),
        "islands": report.islands.islands.len(),
        "issues": issues_json(&report.issues),
    })
}

/// The buses of a result document.
pub fn bus_rows(net: &Network, sol: &PowerFlowSolution) -> Vec<BusRow> {
    let base = net.base_mva();
    net.buses()
        .iter()
        .enumerate()
        .map(|(i, b)| BusRow {
            id: b.external_id,
            kind: kind_str(sol.bus_kinds[i]),
            vm_pu: sol.vm_pu[i],
            va_deg: rad_to_deg(sol.va_rad[i]),
            p_injection_mw: sol.p_injection_pu[i] * base,
            q_injection_mvar: sol.q_injection_pu[i] * base,
        })
        .collect()
}

/// The generators of a result document.
pub fn generator_rows(net: &Network, sol: &PowerFlowSolution) -> Vec<GeneratorRow> {
    let base = net.base_mva();
    net.generators()
        .iter()
        .enumerate()
        .map(|(k, g)| GeneratorRow {
            index: k + 1,
            bus: net.bus(g.bus).external_id,
            in_service: g.in_service,
            p_mw: sol.gen_p_pu[k] * base,
            q_mvar: sol.gen_q_pu[k] * base,
        })
        .collect()
}

/// The branches of a result document.
pub fn branch_rows(net: &Network, sol: &PowerFlowSolution) -> Vec<BranchRow> {
    let base = net.base_mva();
    net.branches()
        .iter()
        .zip(&sol.branch_flows)
        .enumerate()
        .map(|(k, (br, f))| BranchRow {
            index: k + 1,
            from: net.bus(br.from).external_id,
            to: net.bus(br.to).external_id,
            in_service: br.in_service,
            p_from_mw: f.p_from_pu * base,
            q_from_mvar: f.q_from_pu * base,
            p_to_mw: f.p_to_pu * base,
            q_to_mvar: f.q_to_pu * base,
            p_loss_mw: (f.p_from_pu + f.p_to_pu) * base,
            q_loss_mvar: (f.q_from_pu + f.q_to_pu) * base,
            loading_percent: branch_loading_percent(net, sol, k),
        })
        .collect()
}

/// Builds the result document of a converged solve. `warnings` are the
/// validation warnings of the network (reclassified buses, etc.).
pub fn solution_to_json(net: &Network, sol: &PowerFlowSolution, warnings: &[Issue]) -> Value {
    let mut doc = solution_head(net, sol, warnings);
    fill_rows(&mut doc, net, sol);
    doc
}

/// Puts the rows in a document of [`solution_head`].
pub(crate) fn fill_rows(doc: &mut Value, net: &Network, sol: &PowerFlowSolution) {
    doc["buses"] = json!(bus_rows(net, sol));
    doc["generators"] = json!(generator_rows(net, sol));
    doc["branches"] = json!(branch_rows(net, sol));
}

/// The result document with empty lists of buses, generators and branches.
pub(crate) fn solution_head(net: &Network, sol: &PowerFlowSolution, warnings: &[Issue]) -> Value {
    let base = net.base_mva();
    let energized: Vec<usize> = (0..net.buses().len())
        .filter(|&i| sol.bus_kinds[i] != BusKind::Isolated)
        .collect();
    let vmin = energized
        .iter()
        .map(|&i| sol.vm_pu[i])
        .fold(f64::INFINITY, f64::min);
    let vmax = energized
        .iter()
        .map(|&i| sol.vm_pu[i])
        .fold(f64::NEG_INFINITY, f64::max);
    let losses = sol.total_branch_losses_pu();
    let load = sol.total_load_pu(net);
    let overloaded = net
        .branches()
        .iter()
        .enumerate()
        .filter(|(k, br)| {
            branch_loading_percent(net, sol, *k).is_some_and(|l| l > br.max_loading_percent)
        })
        .count();

    json!({
        "format": FORMAT,
        "version": VERSION,
        "case": net.name,
        "method": sol.method.as_str(),
        "status": "converged",
        "base_mva": base,
        "convergence": {
            "iterations": sol.convergence.iterations,
            "max_mismatch_pu": sol.convergence.max_mismatch_pu,
            "tolerance_pu": if sol.convergence.tolerance_pu.is_finite() { json!(sol.convergence.tolerance_pu) } else { Value::Null },
            "mismatch_history_pu": sol.convergence.mismatch_history,
        },
        "summary": {
            "buses": net.buses().len(),
            "branches": net.branches().len(),
            "generation_mw": sol.gen_p_pu.iter().sum::<f64>() * base,
            "generation_mvar": sol.gen_q_pu.iter().sum::<f64>() * base,
            "load_mw": load.re * base,
            "load_mvar": load.im * base,
            "branch_losses_mw": losses.re * base,
            "branch_losses_mvar": losses.im * base,
            "vm_min_pu": vmin,
            "vm_max_pu": vmax,
            "overloaded_branches": overloaded,
        },
        "buses": [],
        "generators": [],
        "branches": [],
        "notices": sol.notices.iter().map(|n| json!({"code": n.code, "message": n.message})).collect::<Vec<_>>(),
        "validation": issues_json(warnings),
    })
}

/// Stable status name of a solver error and its machine-readable details.
pub(crate) fn error_parts(err: &PowerFlowError) -> (&'static str, Value) {
    match err {
        PowerFlowError::InvalidNetwork { errors } => {
            ("invalid_network", json!({"issues": issues_json(errors)}))
        }
        PowerFlowError::NotConverged {
            iterations,
            max_mismatch_pu,
            worst_bus,
            tolerance_pu,
            mismatch_history,
        } => (
            "not_converged",
            json!({"iterations": iterations, "max_mismatch_pu": max_mismatch_pu, "worst_bus": worst_bus,
                   "tolerance_pu": tolerance_pu, "mismatch_history_pu": mismatch_history}),
        ),
        PowerFlowError::Diverged {
            iteration,
            mismatch_history,
            ..
        } => (
            "diverged",
            json!({"iteration": iteration, "mismatch_history_pu": mismatch_history}),
        ),
        PowerFlowError::Linear { .. } => ("singular_matrix", json!({})),
        PowerFlowError::ReactiveLimitsInfeasible { .. } => (
            "reactive_limits_infeasible",
            json!({"converges_without_reactive_limits": true}),
        ),
        PowerFlowError::NoneWithinReactiveLimits { source } => {
            let (status, mut details) = error_parts(source);
            details["converges_without_reactive_limits"] = json!(true);
            (status, details)
        }
        PowerFlowError::GenerationLimits { .. } => ("generation_limits", json!({})),
        PowerFlowError::Continuation { .. } => ("continuation_failed", json!({})),
        _ => ("error", json!({})),
    }
}

/// Columns of [`table_csv`] in order; the fields of the result document.
const TABLES: [(&str, &[&str]); 3] = [
    (
        "buses",
        &[
            "id",
            "kind",
            "vm_pu",
            "va_deg",
            "p_injection_mw",
            "q_injection_mvar",
        ],
    ),
    (
        "branches",
        &[
            "index",
            "from",
            "to",
            "in_service",
            "p_from_mw",
            "q_from_mvar",
            "p_to_mw",
            "q_to_mvar",
            "p_loss_mw",
            "q_loss_mvar",
            "loading_percent",
        ],
    ),
    (
        "generators",
        &["index", "bus", "in_service", "p_mw", "q_mvar"],
    ),
];

/// One table of a power-flow result document as CSV: `"buses"`, `"branches"`
/// or `"generators"`, with every digit of the document and an empty cell for
/// `null`. Empty for another name or a document without results.
pub fn table_csv(doc: &Value, table: &str) -> String {
    let columns = TABLES.iter().find(|(name, _)| *name == table);
    let (Some((_, columns)), Some(rows)) = (columns, doc[table].as_array()) else {
        return String::new();
    };
    let mut out = columns.join(",") + "\n";
    for row in rows {
        let cells: Vec<String> = columns
            .iter()
            .map(|c| match &row[*c] {
                Value::Null => String::new(),
                Value::String(s) => s.clone(),
                v => v.to_string(),
            })
            .collect();
        out += &(cells.join(",") + "\n");
    }
    out
}

/// The status name of a failed solve, as in the result documents.
pub fn error_status(err: &PowerFlowError) -> &'static str {
    error_parts(err).0
}

/// Loading of branch `k` in percent of its rating, `max(|S_from|, |S_to|) / rate_a`;
/// `None` without a rating or out of service.
pub fn branch_loading_percent(net: &Network, sol: &PowerFlowSolution, k: usize) -> Option<f64> {
    power_percent(net, sol, k, net.branches()[k].rate_a_mva)
}

/// Apparent power of branch `k` in percent of `rate` (MVA).
pub(crate) fn power_percent(
    net: &Network,
    sol: &PowerFlowSolution,
    k: usize,
    rate: Option<f64>,
) -> Option<f64> {
    let (br, f) = (&net.branches()[k], &sol.branch_flows[k]);
    let base = net.base_mva();
    let sf = f.p_from_pu.hypot(f.q_from_pu) * base;
    let st = f.p_to_pu.hypot(f.q_to_pu) * base;
    rate.filter(|_| br.in_service)
        .map(|r| 100.0 * sf.max(st) / r)
}

/// Loading of branch `k` by current in percent: that of [`branch_loading_percent`]
/// with the power at each end divided by the voltage there. The rating is then the
/// current of `rate_a` at nominal voltage.
pub fn branch_current_percent(net: &Network, sol: &PowerFlowSolution, k: usize) -> Option<f64> {
    current_percent(net, sol, k, net.branches()[k].rate_a_mva)
}

/// Current of branch `k` in percent of that of `rate` (MVA) at nominal voltage.
pub(crate) fn current_percent(
    net: &Network,
    sol: &PowerFlowSolution,
    k: usize,
    rate: Option<f64>,
) -> Option<f64> {
    let (br, f) = (&net.branches()[k], &sol.branch_flows[k]);
    let from = f.p_from_pu.hypot(f.q_from_pu) / sol.vm_pu[br.from.index()];
    let to = f.p_to_pu.hypot(f.q_to_pu) / sol.vm_pu[br.to.index()];
    rate.filter(|_| br.in_service)
        .map(|r| 100.0 * from.max(to) * net.base_mva() / r)
}

/// Builds the result document of a failed solve.
pub fn error_to_json(case: &str, method: &str, err: &PowerFlowError) -> Value {
    let (status, details) = error_parts(err);
    json!({
        "format": FORMAT,
        "version": VERSION,
        "case": case,
        "method": method,
        "status": status,
        "error": {"message": err.to_string(), "details": details},
    })
}
