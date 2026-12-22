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

#[derive(Serialize)]
struct BusOut {
    id: u64,
    kind: &'static str,
    vm_pu: f64,
    va_deg: f64,
    p_injection_mw: f64,
    q_injection_mvar: f64,
}

#[derive(Serialize)]
struct GenOut {
    index: usize,
    bus: u64,
    in_service: bool,
    p_mw: f64,
    q_mvar: f64,
}

#[derive(Serialize)]
struct BranchOut {
    index: usize,
    from: u64,
    to: u64,
    in_service: bool,
    p_from_mw: f64,
    q_from_mvar: f64,
    p_to_mw: f64,
    q_to_mvar: f64,
    p_loss_mw: f64,
    q_loss_mvar: f64,
    /// `max(|S_from|, |S_to|) / rate_a`, in percent; absent without rating.
    #[serde(skip_serializing_if = "Option::is_none")]
    loading_percent: Option<f64>,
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

/// Builds the result document of a converged solve. `warnings` are the
/// validation warnings of the network (reclassified buses, etc.).
pub fn solution_to_json(net: &Network, sol: &PowerFlowSolution, warnings: &[Issue]) -> Value {
    let base = net.base_mva();
    let buses: Vec<BusOut> = net
        .buses()
        .iter()
        .enumerate()
        .map(|(i, b)| BusOut {
            id: b.external_id,
            kind: kind_str(sol.bus_kinds[i]),
            vm_pu: sol.vm_pu[i],
            va_deg: rad_to_deg(sol.va_rad[i]),
            p_injection_mw: sol.p_injection_pu[i] * base,
            q_injection_mvar: sol.q_injection_pu[i] * base,
        })
        .collect();
    let gens: Vec<GenOut> = net
        .generators()
        .iter()
        .enumerate()
        .map(|(k, g)| GenOut {
            index: k + 1,
            bus: net.bus(g.bus).external_id,
            in_service: g.in_service,
            p_mw: sol.gen_p_pu[k] * base,
            q_mvar: sol.gen_q_pu[k] * base,
        })
        .collect();
    let branches: Vec<BranchOut> = net
        .branches()
        .iter()
        .zip(&sol.branch_flows)
        .enumerate()
        .map(|(k, (br, f))| BranchOut {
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
        .collect();

    let energized: Vec<usize> = (0..buses.len())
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
    let load_p: f64 = net
        .loads()
        .iter()
        .filter(|l| l.in_service)
        .map(|l| l.p_pu)
        .sum();
    let load_q: f64 = net
        .loads()
        .iter()
        .filter(|l| l.in_service)
        .map(|l| l.q_pu)
        .sum();
    let overloaded = branches
        .iter()
        .filter(|b| b.loading_percent.is_some_and(|l| l > 100.0))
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
            "buses": buses.len(),
            "branches": branches.len(),
            "generation_mw": sol.gen_p_pu.iter().sum::<f64>() * base,
            "generation_mvar": sol.gen_q_pu.iter().sum::<f64>() * base,
            "load_mw": load_p * base,
            "load_mvar": load_q * base,
            "branch_losses_mw": losses.re * base,
            "branch_losses_mvar": losses.im * base,
            "vm_min_pu": vmin,
            "vm_max_pu": vmax,
            "overloaded_branches": overloaded,
        },
        "buses": buses,
        "generators": gens,
        "branches": branches,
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
        PowerFlowError::ReactiveLimitsInfeasible { .. } => {
            ("reactive_limits_infeasible", json!({}))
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
    let (br, f) = (&net.branches()[k], &sol.branch_flows[k]);
    let base = net.base_mva();
    let sf = f.p_from_pu.hypot(f.q_from_pu) * base;
    let st = f.p_to_pu.hypot(f.q_to_pu) * base;
    br.rate_a_mva
        .filter(|_| br.in_service)
        .map(|r| 100.0 * sf.max(st) / r)
}

/// Loading of branch `k` by current in percent: that of [`branch_loading_percent`]
/// with the power at each end divided by the voltage there. The rating is then the
/// current of `rate_a` at nominal voltage.
pub fn branch_current_percent(net: &Network, sol: &PowerFlowSolution, k: usize) -> Option<f64> {
    let (br, f) = (&net.branches()[k], &sol.branch_flows[k]);
    let from = f.p_from_pu.hypot(f.q_from_pu) / sol.vm_pu[br.from.index()];
    let to = f.p_to_pu.hypot(f.q_to_pu) / sol.vm_pu[br.to.index()];
    br.rate_a_mva
        .filter(|_| br.in_service)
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
