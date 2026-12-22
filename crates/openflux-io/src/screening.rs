//! Outage screening over JSON: the `openflux.screening-request` and
//! `openflux.screening-result` documents, version 0.
//!
//! ```json
//! { "network": { ...openflux.network document... },
//!   "method": "ac" | "dc",
//!   "outages": [[1], [2], [4, 7]],
//!   "overload_percent": 100,
//!   "options": { "tolerance_pu": 1e-8, "max_iterations": 10, "flat_start": false,
//!                "enforce_q_limits": false } }
//! ```
//!
//! Every outage is a full power flow compared with the base case: which
//! branches it overloads, which voltages leave their limits, and how much load
//! it cuts off. Without `outages`, every in-service branch is taken out in turn
//! (N-1).

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use openflux_core::{BranchId, Network, validate};
use openflux_solver::batch::{OutageCase, screen_outages};
use openflux_solver::{AcOptions, Method, PowerFlowError, PowerFlowSolution, solve_ac, solve_dc};

use crate::api::{RequestOptions, ac_options, fnv1a64, parse_method, reproducibility_record};
use crate::json::{NetworkDoc, from_doc};
use crate::results::{branch_loading_percent, error_parts, error_status, issues_json};

/// Format identifier of the result document.
pub const FORMAT: &str = "openflux.screening-result";
/// Current format version.
pub const VERSION: u32 = 0;

/// An overload of the base case counts as new if the loading grows by more than
/// this (percentage points).
const WORSE_LOADING: f64 = 5.0;
/// Loading in percent of rating A above which a branch counts as overloaded.
pub const OVERLOAD_PERCENT: f64 = 100.0;
/// Margin on voltage limits (pu), for buses held exactly at a limit.
const VOLTAGE_MARGIN: f64 = 1e-9;

/// A screening request.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct ScreeningRequest {
    /// The network with everything in service that is in service normally.
    pub network: NetworkDoc,
    /// `"ac"` (default) or `"dc"`.
    #[serde(default)]
    pub method: Option<String>,
    /// Branches taken out together, by their 1-based position in the network;
    /// one entry per outage. Default: every in-service branch in turn.
    #[serde(default)]
    pub outages: Option<Vec<Vec<usize>>>,
    /// Loading (% of rating A) above which a branch counts as overloaded.
    /// Default: [`OVERLOAD_PERCENT`]. Higher where branches may carry more for
    /// a short time after an outage.
    #[serde(default)]
    pub overload_percent: Option<f64>,
    /// Solver options, as for a power flow.
    #[serde(default)]
    pub options: RequestOptions,
}

/// Which outages to screen.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OutageSet {
    /// Every in-service branch in turn (N-1).
    Single,
    /// Every pair of in-service branches (N-2).
    Pairs,
    /// These, each a set of branches taken out together.
    List(Vec<Vec<BranchId>>),
}

impl OutageSet {
    fn branches(&self, net: &Network) -> Vec<Vec<BranchId>> {
        let on: Vec<BranchId> = (0..net.branches().len())
            .filter(|&k| net.branches()[k].in_service)
            .map(BranchId::new)
            .collect();
        match self {
            Self::Single => on.into_iter().map(|b| vec![b]).collect(),
            Self::Pairs => (0..on.len())
                .flat_map(|i| on[i + 1..].iter().map(move |&b| (i, b)))
                .map(|(i, b)| vec![on[i], b])
                .collect(),
            Self::List(list) => list.clone(),
        }
    }

    /// Identifies the set in the reproducibility record.
    fn record(&self) -> String {
        match self {
            Self::Single => "each_in_service_branch".into(),
            Self::Pairs => "each_pair_of_in_service_branches".into(),
            Self::List(list) => {
                let text: Vec<Vec<usize>> = list
                    .iter()
                    .map(|o| o.iter().map(|b| b.index() + 1).collect())
                    .collect();
                format!(
                    "fnv1a64:{:016x}",
                    fnv1a64(json!(text).to_string().as_bytes())
                )
            }
        }
    }
}

/// Loadings and voltages of one solved network, compared with the limits.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Limits {
    /// Highest loading (%); `None` if no in-service branch has a rating.
    pub max_loading_percent: Option<f64>,
    /// The branch with that loading (1-based position in the network).
    pub max_loading_branch: Option<usize>,
    /// Branches loaded above the overload limit, by default 100 %.
    pub overloads: usize,
    /// Lowest voltage (pu). Voltage fields are `None` for DC.
    pub vm_min_pu: Option<f64>,
    /// Number of the bus with the lowest voltage.
    pub vm_min_bus: Option<u64>,
    /// Highest voltage (pu).
    pub vm_max_pu: Option<f64>,
    /// Number of the bus with the highest voltage.
    pub vm_max_bus: Option<u64>,
    /// Buses outside their voltage limits.
    pub voltage_violations: Option<usize>,
}

/// Loading of every branch and state of every bus.
pub(crate) struct State {
    /// Percent of the rating; `None` without one or out of service.
    pub(crate) loading: Vec<Option<f64>>,
    /// Outside the voltage limits.
    pub(crate) voltage_violated: Vec<bool>,
}

/// One screened outage.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct OutageRow {
    /// Branches out of service (1-based positions in the network).
    pub branches: Vec<usize>,
    /// `"converged"`, or the status of the failed power flow.
    pub status: &'static str,
    /// Newton iterations; `None` without a solution.
    pub iterations: Option<usize>,
    /// Loadings and voltages; all empty without a solution.
    #[serde(flatten)]
    pub limits: Limits,
    /// Overloads that the base case does not have, or that are more than 5
    /// percentage points worse.
    pub new_overloads: usize,
    /// Buses outside their voltage limits that are within them in the base case.
    pub new_voltage_violations: usize,
    /// Number of separate parts of the network that are still supplied.
    pub islands: usize,
    /// Numbers of the buses cut off from every source.
    pub lost_buses: Vec<u64>,
    /// Load at these buses (MW).
    pub lost_load_mw: f64,
    /// Converged, no new violation, no load lost.
    pub secure: bool,
}

/// A finished screening.
#[derive(Clone, Debug, PartialEq)]
pub struct Screening {
    /// Limits in the base case.
    pub base: Limits,
    /// One row per outage, in the order asked for.
    pub outages: Vec<OutageRow>,
}

impl Screening {
    /// Positions in [`Self::outages`], most severe first: no solution, then the
    /// number of new violations, the load lost and the highest loading.
    pub fn by_severity(&self) -> Vec<usize> {
        let key = |i: usize| {
            let r = &self.outages[i];
            (
                r.status != "converged",
                r.new_overloads + r.new_voltage_violations,
                r.lost_load_mw,
                r.limits.max_loading_percent.unwrap_or(0.0),
            )
        };
        let mut order: Vec<usize> = (0..self.outages.len()).collect();
        order.sort_by(|&a, &b| {
            let ((sa, na, la, ma), (sb, nb, lb, mb)) = (key(a), key(b));
            sb.cmp(&sa)
                .then(nb.cmp(&na))
                .then(lb.total_cmp(&la))
                .then(mb.total_cmp(&ma))
        });
        order
    }
}

/// Measures a solution against the limits.
pub(crate) fn measure(
    net: &Network,
    sol: &PowerFlowSolution,
    overload_percent: f64,
) -> (Limits, State) {
    let mut limits = Limits::default();
    let loading = |k| branch_loading_percent(net, sol, k);
    let mut state = State {
        loading: (0..net.branches().len()).map(loading).collect(),
        voltage_violated: vec![false; net.buses().len()],
    };
    for (k, loading) in state.loading.iter().enumerate() {
        let Some(loading) = *loading else { continue };
        if limits.max_loading_percent.is_none_or(|m| loading > m) {
            limits.max_loading_percent = Some(loading);
            limits.max_loading_branch = Some(k + 1);
        }
        limits.overloads += usize::from(loading > overload_percent);
    }
    if sol.method == Method::AcNewtonRaphson {
        for (i, bus) in net.buses().iter().enumerate() {
            if sol.bus_kinds[i] == openflux_core::BusKind::Isolated {
                continue;
            }
            let vm = sol.vm_pu[i];
            if limits.vm_min_pu.is_none_or(|m| vm < m) {
                (limits.vm_min_pu, limits.vm_min_bus) = (Some(vm), Some(bus.external_id));
            }
            if limits.vm_max_pu.is_none_or(|m| vm > m) {
                (limits.vm_max_pu, limits.vm_max_bus) = (Some(vm), Some(bus.external_id));
            }
            state.voltage_violated[i] =
                vm < bus.vm_min_pu - VOLTAGE_MARGIN || vm > bus.vm_max_pu + VOLTAGE_MARGIN;
        }
        let violations = state.voltage_violated.iter().filter(|v| **v).count();
        limits.voltage_violations = Some(violations);
    }
    (limits, state)
}

impl State {
    /// Overloads and voltage violations that `base` does not have.
    fn new_violations(&self, base: &Self, overload_percent: f64) -> (usize, usize) {
        let worse = |(now, was): &(&Option<f64>, &Option<f64>)| {
            let (now, was) = (now.unwrap_or(0.0), was.unwrap_or(0.0));
            now > overload_percent && (was <= overload_percent || now > was + WORSE_LOADING)
        };
        let voltage = self.voltage_violated.iter().zip(&base.voltage_violated);
        (
            self.loading.iter().zip(&base.loading).filter(worse).count(),
            voltage.filter(|(now, was)| **now && !**was).count(),
        )
    }
}

fn row(
    case: &OutageCase<'_>,
    branches: &[BranchId],
    base: &State,
    overload_percent: f64,
) -> OutageRow {
    let net = case.network;
    let lost_load: f64 = net
        .loads()
        .iter()
        .filter(|l| l.in_service && case.unsupplied.binary_search(&l.bus).is_ok())
        .map(|l| l.p_pu)
        .fold(0.0, |sum, p| sum + p); // `sum()` of nothing is -0.0
    let mut row = OutageRow {
        branches: branches.iter().map(|b| b.index() + 1).collect(),
        status: "converged",
        iterations: None,
        limits: Limits::default(),
        new_overloads: 0,
        new_voltage_violations: 0,
        islands: case.islands,
        lost_buses: case
            .unsupplied
            .iter()
            .map(|&b| net.bus(b).external_id)
            .collect(),
        lost_load_mw: lost_load * net.base_mva(),
        secure: false,
    };
    match &case.result {
        Ok(sol) => {
            let (limits, state) = measure(net, sol, overload_percent);
            let (overloads, voltage) = state.new_violations(base, overload_percent);
            row.iterations = Some(sol.convergence.iterations);
            row.limits = limits;
            row.new_overloads = overloads;
            row.new_voltage_violations = voltage;
            row.secure = overloads + voltage == 0 && lost_load == 0.0;
        }
        Err(e) => row.status = error_status(e),
    }
    row
}

/// Solves the base case and every outage. A branch counts as overloaded above
/// `overload_percent` of its rating.
///
/// # Errors
/// The base case has no solution, so there is nothing to compare with.
pub fn screen(
    net: &Network,
    outages: &OutageSet,
    method: Method,
    options: &AcOptions,
    overload_percent: f64,
    threads: usize,
) -> Result<Screening, PowerFlowError> {
    let solution = match method {
        Method::AcNewtonRaphson => solve_ac(net, options),
        Method::Dc => solve_dc(net),
    }?;
    let (limits, base) = measure(net, &solution, overload_percent);
    let list = outages.branches(net);
    let rows = screen_outages(net, &list, method, options, threads, |case| {
        row(&case, &list[case.index], &base, overload_percent)
    });
    Ok(Screening {
        base: limits,
        outages: rows,
    })
}

/// Runs a screening and returns its document, reproducibility record included,
/// next to the result itself.
pub fn run_screening(
    net: &Network,
    outages: &OutageSet,
    method: Method,
    options: &AcOptions,
    overload_percent: f64,
    threads: usize,
) -> (Value, Result<Screening, PowerFlowError>) {
    let result = screen(net, outages, method, options, overload_percent, threads);
    let mut doc = json!({
        "format": FORMAT,
        "version": VERSION,
        "case": net.name,
        "method": method.as_str(),
    });
    match &result {
        Ok(s) => {
            let count = |f: fn(&OutageRow) -> bool| s.outages.iter().filter(|r| f(r)).count();
            let warnings: Vec<_> = validate(net).warnings().cloned().collect();
            doc["status"] = json!("converged");
            doc["base"] = json!(s.base);
            doc["summary"] = json!({
                "outages": s.outages.len(),
                "secure": count(|r| r.secure),
                "with_new_violations": count(|r| r.new_overloads + r.new_voltage_violations > 0),
                "with_lost_load": count(|r| r.lost_load_mw != 0.0),
                "without_solution": count(|r| r.status != "converged"),
            });
            doc["outages"] = json!(s.outages);
            doc["validation"] = issues_json(&warnings);
        }
        Err(e) => {
            let (status, details) = error_parts(e);
            doc["status"] = json!(status);
            doc["error"] = json!({"message": e.to_string(), "details": details});
        }
    }
    doc["reproducibility"] = reproducibility_record(
        net,
        "openflux.screening-request/v0",
        method.as_str(),
        json!({
            "outages": outages.record(),
            "overload_percent": overload_percent,
            "tolerance_pu": options.tolerance_pu,
            "max_iterations": options.max_iterations,
            "initialization": options.initialization.as_str(),
            "enforce_q_limits": options.enforce_q_limits,
        }),
    );
    (doc, result)
}

/// The outages as CSV, in the order of the document. Several branches or buses
/// in one field are separated by spaces.
pub fn outages_csv(net: &Network, screening: &Screening) -> String {
    let mut out = String::from(
        "branches,from_to,status,secure,max_loading_percent,max_loading_branch,overloads,\
         new_overloads,vm_min_pu,vm_min_bus,vm_max_pu,vm_max_bus,voltage_violations,\
         new_voltage_violations,islands,lost_buses,lost_load_mw,iterations\n",
    );
    fn cell<T: ToString>(v: Option<T>) -> String {
        v.map_or(String::new(), |v| v.to_string())
    }
    fn list<T: ToString>(v: &[T]) -> String {
        v.iter().map(T::to_string).collect::<Vec<_>>().join(" ")
    }
    for r in &screening.outages {
        let l = &r.limits;
        out += &[
            list(&r.branches),
            list(&r.branches.iter().map(|&k| ends(net, k)).collect::<Vec<_>>()),
            r.status.to_string(),
            r.secure.to_string(),
            cell(l.max_loading_percent),
            cell(l.max_loading_branch),
            l.overloads.to_string(),
            r.new_overloads.to_string(),
            cell(l.vm_min_pu),
            cell(l.vm_min_bus),
            cell(l.vm_max_pu),
            cell(l.vm_max_bus),
            cell(l.voltage_violations),
            r.new_voltage_violations.to_string(),
            r.islands.to_string(),
            list(&r.lost_buses),
            r.lost_load_mw.to_string(),
            cell(r.iterations),
        ]
        .join(",");
        out.push('\n');
    }
    out
}

/// The end buses of a branch (1-based position), such as `"69-70"`.
pub fn ends(net: &Network, branch: usize) -> String {
    let b = &net.branches()[branch - 1];
    format!(
        "{}-{}",
        net.bus(b.from).external_id,
        net.bus(b.to).external_id
    )
}

fn bad_request(message: String) -> Value {
    json!({"format": FORMAT, "version": VERSION, "status": "bad_request", "error": {"message": message}})
}

/// Checks an overload limit given by a caller.
///
/// # Errors
/// It is not a positive number.
pub fn check_overload_percent(value: f64) -> Result<f64, String> {
    if value.is_finite() && value > 0.0 {
        Ok(value)
    } else {
        Err(format!(
            "overload_percent must be a positive number, not {value}"
        ))
    }
}

type Study = (Network, OutageSet, Method, AcOptions, f64);

fn parse(req: &ScreeningRequest) -> Result<Study, String> {
    let net = from_doc(&req.network).map_err(|e| e.to_string())?;
    let name = req.method.as_deref().unwrap_or("ac");
    let method = parse_method(name)
        .ok_or_else(|| format!("unknown method {name:?} (expected \"ac\" or \"dc\")"))?;
    let options = ac_options(&req.options)?;
    let count = net.branches().len();
    let outages = match &req.outages {
        None => OutageSet::Single,
        Some(list) => OutageSet::List(
            list.iter()
                .map(|o| {
                    o.iter()
                        .map(|&k| match k {
                            1.. if k <= count => Ok(BranchId::new(k - 1)),
                            _ => Err(format!(
                                "there is no branch {k}; they count from 1 to {count}"
                            )),
                        })
                        .collect()
                })
                .collect::<Result<_, String>>()?,
        ),
    };
    let overload = check_overload_percent(req.overload_percent.unwrap_or(OVERLOAD_PERCENT))?;
    Ok((net, outages, method, options, overload))
}

/// Handles a request given as JSON text and returns JSON text. `threads = 0`
/// uses all processors; use 1 where there are no threads (WebAssembly).
pub fn handle_screening_json(text: &str, threads: usize) -> String {
    let request = serde_json::from_str::<ScreeningRequest>(text)
        .map_err(|e| format!("invalid request: {e}"))
        .and_then(|req| parse(&req));
    match request {
        Ok((net, outages, method, options, overload)) => {
            run_screening(&net, &outages, method, &options, overload, threads).0
        }
        Err(message) => bad_request(message),
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A ring 1-2-3 and a radial bus 4 behind bus 3. The line 1-2 carries more
    /// than its rating when 1-3 is out; bus 3 then drops below its limit.
    const NET: &str = r#"{"format":"openflux.network","version":0,"base_mva":100,
      "buses":[{"id":1,"kind":"slack","base_kv":110},
               {"id":2,"kind":"pq","base_kv":110,"vm_min_pu":0.9},
               {"id":3,"kind":"pq","base_kv":110,"vm_min_pu":0.988},
               {"id":4,"kind":"pq","base_kv":110,"vm_min_pu":0.5}],
      "branches":[{"from":1,"to":2,"r_pu":0.01,"x_pu":0.1,"rate_a_mva":60},
                  {"from":1,"to":3,"r_pu":0.01,"x_pu":0.1,"rate_a_mva":90},
                  {"from":2,"to":3,"r_pu":0.01,"x_pu":0.1},
                  {"from":3,"to":4,"r_pu":0.01,"x_pu":0.1}],
      "generators":[{"bus":1,"p_mw":0}],
      "loads":[{"bus":2,"p_mw":30},{"bus":3,"p_mw":30},{"bus":4,"p_mw":12.5}]}"#;

    fn run(extra: &str) -> Value {
        let text = format!(r#"{{"network":{NET}{extra}}}"#);
        serde_json::from_str(&handle_screening_json(&text, 1)).unwrap()
    }

    #[test]
    fn rows_compare_every_outage_with_the_base_case() {
        let doc = run("");
        assert_eq!(doc["status"], "converged", "{doc}");
        assert_eq!(doc["base"]["overloads"], 0);
        assert_eq!(doc["base"]["voltage_violations"], 0);
        assert_eq!(
            doc["summary"],
            json!({"outages": 4, "secure": 2, "with_new_violations": 1,
                   "with_lost_load": 1, "without_solution": 0})
        );
        let rows = doc["outages"].as_array().unwrap();
        // Without 1-3, all load flows over 1-2.
        assert_eq!(rows[1]["branches"], json!([2]));
        assert_eq!(rows[1]["max_loading_branch"], 1);
        assert_eq!(rows[1]["new_overloads"], 1);
        assert_eq!(rows[1]["new_voltage_violations"], 1);
        // Without 3-4, bus 4 is dark and the rest is solved.
        assert_eq!(rows[3]["status"], "converged");
        assert_eq!(rows[3]["lost_buses"], json!([4]));
        assert_eq!(rows[3]["lost_load_mw"], 12.5);
        assert_eq!(rows[3]["islands"], 1);
        assert_eq!(rows[3]["secure"], false);
        assert_eq!(
            doc["reproducibility"]["options"]["outages"],
            "each_in_service_branch"
        );
    }

    #[test]
    fn listed_outages_and_dc() {
        let doc = run(r#","method":"dc","outages":[[2,1],[],[3]]"#);
        let rows = doc["outages"].as_array().unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0]["lost_buses"], json!([2, 3, 4]));
        assert_eq!(rows[0]["lost_load_mw"], 72.5);
        assert_eq!(rows[1]["secure"], true);
        assert_eq!(rows[2]["vm_min_pu"], Value::Null);
        assert_eq!(rows[2]["voltage_violations"], Value::Null);
    }

    #[test]
    fn bad_requests_and_failed_base_cases_are_reported() {
        for bad in [
            r#","outages":[[0]]"#,
            r#","outages":[[5]]"#,
            r#","method":"xx""#,
            r#","options":{"tolerance_pu":0}"#,
            r#","outage":[]"#,
        ] {
            assert_eq!(run(bad)["status"], "bad_request", "{bad}");
        }
        let heavy = format!(r#"{{"network":{NET}}}"#).replace("12.5", "99999");
        let doc: Value = serde_json::from_str(&handle_screening_json(&heavy, 1)).unwrap();
        assert_ne!(doc["status"], "converged");
        assert!(doc.get("outages").is_none() && doc["error"]["message"].is_string());
    }

    #[test]
    fn a_higher_overload_limit_leaves_out_the_overloads_below_it() {
        let run = |limit: &str| -> Value {
            let text = handle_screening_json(&format!(r#"{{"network":{NET}{limit}}}"#), 1);
            serde_json::from_str(&text).unwrap()
        };
        let usual = run("");
        let loading = usual["outages"][1]["max_loading_percent"].as_f64().unwrap();
        assert_eq!(usual["outages"][1]["new_overloads"], 1);
        assert_eq!(run(",\"overload_percent\":100"), usual);
        let above = run(&format!(",\"overload_percent\":{}", loading + 1.0));
        assert_eq!(above["outages"][1]["new_overloads"], 0);
        assert_eq!(above["outages"][1]["overloads"], 0);
        assert_eq!(above["outages"][1]["max_loading_percent"], loading);
        let below = run(&format!(",\"overload_percent\":{}", loading - 1.0));
        assert_eq!(below["outages"][1]["new_overloads"], 1);
        for wrong in ["0", "-5"] {
            let doc = run(&format!(",\"overload_percent\":{wrong}"));
            assert_eq!(doc["status"], "bad_request");
        }
    }

    #[test]
    fn severity_puts_failures_first_then_violations_then_lost_load() {
        let doc: ScreeningRequest =
            serde_json::from_str(&format!(r#"{{"network":{NET}}}"#)).unwrap();
        let (net, set, method, options, overload) = parse(&doc).unwrap();
        let mut s = screen(&net, &set, method, &options, overload, 1).unwrap();
        assert_eq!(s.by_severity()[..2], [1, 3]);
        s.outages[0].status = "not_converged";
        assert_eq!(s.by_severity()[..3], [0, 1, 3]);
        let csv = outages_csv(&net, &s);
        assert_eq!(csv.lines().count(), 5);
        assert!(
            csv.lines()
                .nth(4)
                .unwrap()
                .starts_with("4,3-4,converged,false,")
        );
        let columns = |l: &str| l.split(',').count();
        assert!(
            csv.lines()
                .all(|l| columns(l) == columns(csv.lines().next().unwrap()))
        );
    }
}
