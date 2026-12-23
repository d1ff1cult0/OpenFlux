//! Outage screening over JSON: the `openflux.screening-request` and
//! `openflux.screening-result` documents, version 0.
//!
//! ```json
//! { "network": { ...openflux.network document... },
//!   "method": "ac" | "dc",
//!   "outages": "branches" | "pairs" | "generators" | "all" | [[1], [4, 7],
//!              { "name": "Unit 2 and a line", "branches": [3], "generators": [2] }],
//!   "lost_generation": "share" | "slack",
//!   "overload_percent": 100,
//!   "loading": "power" | "current",
//!   "outage_rating": "a" | "b" | "c",
//!   "options": { "tolerance_pu": 1e-8, "max_iterations": 10, "flat_start": false,
//!                "enforce_q_limits": false } }
//! ```
//!
//! Every outage is a full power flow compared with the base case: which
//! branches it overloads, which voltages leave their limits, and how much load
//! it cuts off. Without `outages`, every in-service branch is taken out in turn
//! (N-1). The remaining generators share what a lost one produced, up to their
//! limits, or the slack bus covers it.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use openflux_core::topology::islands;
use openflux_core::{Branch, BranchId, GenId, Network, missing_ratings, validate};
use openflux_solver::batch::{Outage, OutageCase, Scenarios, map_scenarios, screen_outages};
use openflux_solver::{AcOptions, Method, PowerFlowError, PowerFlowSolution, solve_ac, solve_dc};

use crate::api::{RequestOptions, ac_options, fnv1a64, parse_method, reproducibility_record};
use crate::json::{NetworkDoc, from_doc};
use crate::results::{current_percent, error_parts, error_status, issues_json, power_percent};

/// Format identifier of the result document.
pub const FORMAT: &str = "openflux.screening-result";
/// Current format version.
pub const VERSION: u32 = 0;

/// An overload of the base case counts as worse if the loading grows by more than
/// this (percentage points).
const WORSE_LOADING: f64 = 5.0;
/// Loading in percent of rating A above which a branch counts as overloaded.
pub const OVERLOAD_PERCENT: f64 = 100.0;
/// Margin on voltage limits (pu), for buses held exactly at a limit.
pub(crate) const VOLTAGE_MARGIN: f64 = 1e-9;
/// Generation beyond the limits (pu) that rounding can explain.
pub(crate) const MISSING_MARGIN: f64 = 1e-6;

/// A screening request.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct ScreeningRequest {
    /// The network with everything in service that is in service normally.
    pub network: NetworkDoc,
    /// `"ac"` (default) or `"dc"`.
    #[serde(default)]
    pub method: Option<String>,
    /// Which outages, as [`OutageSet::from_json`] reads them. Default: every
    /// in-service branch in turn.
    #[serde(default)]
    pub outages: Option<Value>,
    /// What covers the output of a lost generator: `"share"` (default) or
    /// `"slack"`, see [`LostGeneration`].
    #[serde(default)]
    pub lost_generation: Option<String>,
    /// Loading (% of rating A) above which a branch counts as overloaded.
    /// Default: [`OVERLOAD_PERCENT`]. Higher where branches may carry more for
    /// a short time after an outage.
    #[serde(default)]
    pub overload_percent: Option<f64>,
    /// How a loading is measured: `"power"` (default) or `"current"`, see
    /// [`Loading`].
    #[serde(default)]
    pub loading: Option<String>,
    /// The rating that applies after an outage: `"a"` (default), `"b"` or `"c"`,
    /// see [`Rating`].
    #[serde(default)]
    pub outage_rating: Option<String>,
    /// Solver options, as for a power flow.
    #[serde(default)]
    pub options: RequestOptions,
}

/// What covers the output of a lost generator.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum LostGeneration {
    /// The other generators in the same part of the network, in proportion to
    /// the room each has up to its limit. The slack bus covers what does not fit
    /// and the change in losses.
    #[default]
    Share,
    /// The slack bus, as in a plain power flow without the generator. If the
    /// slack bus has no generator left, the first bus with one takes its role
    /// and has to cover all of it, however small that generator is.
    Slack,
}

impl LostGeneration {
    /// Name in requests and records.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Slack => "slack",
            Self::Share => "share",
        }
    }

    /// Reads a name.
    ///
    /// # Errors
    /// There is no such rule.
    pub fn from_name(name: &str) -> Result<Self, String> {
        [Self::Slack, Self::Share]
            .into_iter()
            .find(|r| r.as_str() == name)
            .ok_or_else(|| {
                format!("unknown lost_generation {name:?} (expected \"slack\" or \"share\")")
            })
    }
}

/// What the loading of a branch compares with its rating.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum Loading {
    /// Apparent power, as MATPOWER does.
    #[default]
    Power,
    /// Current: the apparent power divided by the voltage in per unit. That is what
    /// heats a line, and what pandapower shows.
    Current,
}

impl Loading {
    /// Name in requests and records.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Power => "power",
            Self::Current => "current",
        }
    }

    /// Reads a name.
    ///
    /// # Errors
    /// It is neither `"power"` nor `"current"`.
    pub fn from_name(name: &str) -> Result<Self, String> {
        [Self::Power, Self::Current]
            .into_iter()
            .find(|l| l.as_str() == name)
            .ok_or_else(|| format!("unknown loading {name:?} (expected \"power\" or \"current\")"))
    }

    fn percent(
        self,
        net: &Network,
        sol: &PowerFlowSolution,
        branch: usize,
        rating: Rating,
    ) -> Option<f64> {
        let rate = rating.of(&net.branches()[branch]);
        match self {
            Self::Power => power_percent(net, sol, branch, rate),
            Self::Current => current_percent(net, sol, branch, rate),
        }
    }
}

/// One of the three ratings of a branch.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum Rating {
    /// The continuous rating.
    #[default]
    A,
    /// What the branch can carry for a limited time after an outage. A branch without
    /// it has its rating A.
    B,
    /// The third rating. A branch without it has its rating B, or else A.
    C,
}

impl Rating {
    /// Name in requests and records.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::A => "a",
            Self::B => "b",
            Self::C => "c",
        }
    }

    /// Reads a name for the study of a network.
    ///
    /// # Errors
    /// It is not `"a"`, `"b"` or `"c"`, or no branch of the network has that rating.
    pub fn from_name(name: &str, net: &Network) -> Result<Self, String> {
        let rating = [Self::A, Self::B, Self::C]
            .into_iter()
            .find(|r| r.as_str() == name)
            .ok_or_else(|| format!("unknown rating {name:?} (expected \"a\", \"b\" or \"c\")"))?;
        let has = |b: &Branch| match rating {
            Self::A => true,
            Self::B => b.rate_b_mva.is_some(),
            Self::C => b.rate_c_mva.is_some(),
        };
        if rating != Self::A && !net.branches().iter().any(has) {
            return Err(format!(
                "no branch of this network has a rating {}",
                name.to_uppercase()
            ));
        }
        Ok(rating)
    }

    fn of(self, branch: &Branch) -> Option<f64> {
        let (a, b, c) = (branch.rate_a_mva, branch.rate_b_mva, branch.rate_c_mva);
        match self {
            Self::A => a,
            Self::B => b.or(a),
            Self::C => c.or(b).or(a),
        }
    }
}

/// An outage of a list, with the name its owner gave it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NamedOutage {
    /// Such as `"Double circuit north"`; only repeated in the result.
    pub name: Option<String>,
    /// What is taken out of service together.
    pub outage: Outage,
}

impl From<Outage> for NamedOutage {
    fn from(outage: Outage) -> Self {
        Self { name: None, outage }
    }
}

/// Which outages to screen.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OutageSet {
    /// Every in-service branch in turn (N-1).
    Single,
    /// Every pair of in-service branches (N-2).
    Pairs,
    /// Every in-service generator in turn.
    Generators,
    /// Every in-service branch and then every in-service generator in turn.
    All,
    /// These.
    List(Vec<NamedOutage>),
}

/// An outage as an object.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OutageDoc {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    branches: Vec<usize>,
    #[serde(default)]
    generators: Vec<usize>,
}

/// Positions counted from 1, as indices.
fn positions(list: &[usize], count: usize, what: &str) -> Result<Vec<usize>, String> {
    list.iter()
        .map(|&k| match k {
            1.. if k <= count => Ok(k - 1),
            _ => Err(format!(
                "there is no {what} {k}; they count from 1 to {count}"
            )),
        })
        .collect()
}

impl OutageSet {
    /// Reads the `outages` of a request: `"branches"`, `"pairs"`,
    /// `"generators"`, `"all"`, or a list whose entries are either branches or
    /// objects with `name`, `branches` and `generators`. Branches and
    /// generators are 1-based positions in the network.
    ///
    /// # Errors
    /// It is something else, or names an element that the network does not have.
    pub fn from_json(value: &Value, net: &Network) -> Result<Self, String> {
        let list = match value {
            Value::String(name) => {
                return match name.as_str() {
                    "branches" => Ok(Self::Single),
                    "pairs" => Ok(Self::Pairs),
                    "generators" => Ok(Self::Generators),
                    "all" => Ok(Self::All),
                    _ => Err(format!(
                        "unknown outages {name:?} (expected \"branches\", \"pairs\", \
                         \"generators\", \"all\" or a list)"
                    )),
                };
            }
            Value::Array(list) => list,
            _ => return Err("outages must be a name or a list".into()),
        };
        let read = |entry: &Value| {
            let doc = if entry.is_array() {
                Vec::<usize>::deserialize(entry).map(|branches| OutageDoc {
                    name: None,
                    branches,
                    generators: Vec::new(),
                })
            } else {
                OutageDoc::deserialize(entry)
            }
            .map_err(|e| e.to_string())?;
            let branches = positions(&doc.branches, net.branches().len(), "branch")?;
            let generators = positions(&doc.generators, net.generators().len(), "generator")?;
            Ok(NamedOutage {
                name: doc.name,
                outage: Outage {
                    branches: branches.into_iter().map(BranchId::new).collect(),
                    generators: generators.into_iter().map(GenId::new).collect(),
                },
            })
        };
        list.iter()
            .enumerate()
            .map(|(i, entry)| read(entry).map_err(|e: String| format!("outage {}: {e}", i + 1)))
            .collect::<Result<_, _>>()
            .map(Self::List)
    }

    /// The outages, in the order of the rows of a result.
    pub fn outages(&self, net: &Network) -> Vec<Outage> {
        let on: Vec<BranchId> = (0..net.branches().len())
            .filter(|&k| net.branches()[k].in_service)
            .map(BranchId::new)
            .collect();
        let branches = || on.iter().map(|&b| Outage::from(vec![b]));
        let generators = || {
            (0..net.generators().len())
                .filter(|&k| net.generators()[k].in_service)
                .map(|k| Outage {
                    branches: Vec::new(),
                    generators: vec![GenId::new(k)],
                })
        };
        match self {
            Self::Single => branches().collect(),
            Self::Pairs => (0..on.len())
                .flat_map(|i| on[i + 1..].iter().map(move |&b| (i, b)))
                .map(|(i, b)| vec![on[i], b].into())
                .collect(),
            Self::Generators => generators().collect(),
            Self::All => branches().chain(generators()).collect(),
            Self::List(list) => list.iter().map(|o| o.outage.clone()).collect(),
        }
    }

    pub(crate) fn name(&self, index: usize) -> Option<String> {
        match self {
            Self::List(list) => list[index].name.clone(),
            _ => None,
        }
    }

    /// Identifies the set in the reproducibility record.
    pub(crate) fn record(&self) -> String {
        match self {
            Self::Single => "each_in_service_branch".into(),
            Self::Pairs => "each_pair_of_in_service_branches".into(),
            Self::Generators => "each_in_service_generator".into(),
            Self::All => "each_in_service_branch_and_generator".into(),
            Self::List(list) => {
                let text: Vec<Value> = list
                    .iter()
                    .map(|NamedOutage { outage: o, .. }| {
                        let branches: Vec<_> = o.branches.iter().map(|b| b.index() + 1).collect();
                        let generators: Vec<_> =
                            o.generators.iter().map(|g| g.index() + 1).collect();
                        if generators.is_empty() {
                            json!(branches)
                        } else {
                            json!({"branches": branches, "generators": generators})
                        }
                    })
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
    /// Loading above which each branch is overloaded.
    pub(crate) limit: Vec<f64>,
    /// Outside the voltage limits.
    pub(crate) voltage_violated: Vec<bool>,
}

/// One screened outage.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct OutageRow {
    /// Name in the list of outages, if it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Branches out of service (1-based positions in the network).
    pub branches: Vec<usize>,
    /// Generators out of service (1-based positions in the network).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub generators: Vec<usize>,
    /// What these generators produce in the base case (MW); `None` without any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lost_generation_mw: Option<f64>,
    /// `"converged"`, or the status of the failed power flow.
    pub status: &'static str,
    /// Newton iterations; `None` without a solution.
    pub iterations: Option<usize>,
    /// Loadings and voltages; all empty without a solution.
    #[serde(flatten)]
    pub limits: Limits,
    /// Branches overloaded here and not in the base case.
    pub new_overloads: usize,
    /// Branches overloaded in the base case whose loading grows by more than 5
    /// percentage points.
    pub worse_overloads: usize,
    /// The branches of both counts (1-based positions in the network), highest
    /// loading first.
    pub affected_branches: Vec<usize>,
    /// Buses outside their voltage limits that are within them in the base case.
    pub new_voltage_violations: usize,
    /// Number of separate parts of the network that are still supplied.
    pub islands: usize,
    /// Numbers of the buses cut off from every source.
    pub lost_buses: Vec<u64>,
    /// Load at these buses (MW).
    pub lost_load_mw: f64,
    /// What the generators that remain have to produce beyond the sum of their
    /// limits (MW), more than in the base case. Each separate part counts by
    /// itself.
    pub missing_generation_mw: f64,
    /// Converged, no new or worse violation, no load lost, enough generation.
    pub secure: bool,
}

impl OutageRow {
    /// New overloads, worse overloads and new voltage violations together.
    pub fn violations(&self) -> usize {
        self.new_overloads + self.worse_overloads + self.new_voltage_violations
    }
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
    /// number of new or worse violations, the load that is lost or lacks
    /// generation, and the highest loading.
    pub fn by_severity(&self) -> Vec<usize> {
        let key = |i: usize| {
            let r = &self.outages[i];
            (
                r.status != "converged",
                r.violations(),
                r.lost_load_mw + r.missing_generation_mw,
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
    (basis, rating): (Loading, Rating),
) -> (Limits, State) {
    let mut limits = Limits::default();
    let loading = |k| basis.percent(net, sol, k, rating);
    let mut state = State {
        loading: (0..net.branches().len()).map(loading).collect(),
        limit: net
            .branches()
            .iter()
            .map(|b| overload_percent * b.max_loading_percent / 100.0)
            .collect(),
        voltage_violated: vec![false; net.buses().len()],
    };
    for (k, loading) in state.loading.iter().enumerate() {
        let Some(loading) = *loading else { continue };
        if limits.max_loading_percent.is_none_or(|m| loading > m) {
            limits.max_loading_percent = Some(loading);
            limits.max_loading_branch = Some(k + 1);
        }
        limits.overloads += usize::from(loading > state.limit[k]);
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

/// Generation (pu) that lacks in parts of the network where the generators have
/// to produce more than their limits allow together. Losses count too.
pub(crate) fn missing_generation(net: &Network, sol: &PowerFlowSolution) -> f64 {
    let islands = islands(net);
    let mut beyond = vec![0.0; islands.islands.len()];
    for (g, p) in net.generators().iter().zip(&sol.gen_p_pu) {
        if let (true, Some(i)) = (g.in_service, islands.island_of[g.bus.index()]) {
            beyond[i] += p - g.p_max_pu;
        }
    }
    beyond
        .iter()
        .map(|b| b.max(0.0))
        .fold(0.0, |sum, b| sum + b)
}

impl State {
    /// Branches overloaded here and not in `base`, and those overloaded in both
    /// and clearly more so here.
    pub(crate) fn overloads(&self, base: &Self) -> (Vec<usize>, Vec<usize>) {
        let loading = |s: &Self, k: usize| s.loading[k].unwrap_or(0.0);
        (0..self.loading.len())
            .filter(|&k| {
                let (now, was, limit) = (loading(self, k), loading(base, k), self.limit[k]);
                now > limit && (was <= limit || now > was + WORSE_LOADING)
            })
            .partition(|&k| loading(base, k) <= self.limit[k])
    }

    /// Buses outside their voltage limits here and not in `base`.
    fn new_voltage_violations(&self, base: &Self) -> usize {
        let voltage = self.voltage_violated.iter().zip(&base.voltage_violated);
        voltage.filter(|(now, was)| **now && !**was).count()
    }
}

fn row(
    case: &OutageCase<'_>,
    (name, outage): (Option<String>, &Outage),
    (before, base, missing_before): (&PowerFlowSolution, &State, f64),
    rules: Rules,
) -> (OutageRow, Option<State>) {
    let net = case.network;
    let lost_load = case.lost_load_pu;
    let mut generators: Vec<usize> = outage.generators.iter().map(|g| g.index()).collect();
    generators.sort_unstable();
    generators.dedup();
    let lost_generation = (!generators.is_empty()).then(|| {
        let lost = generators.iter().map(|&k| before.gen_p_pu[k]);
        lost.fold(0.0, |sum, p| sum + p) * net.base_mva()
    });
    let mut row = OutageRow {
        name,
        branches: outage.branches.iter().map(|b| b.index() + 1).collect(),
        generators: generators.iter().map(|k| k + 1).collect(),
        lost_generation_mw: lost_generation,
        status: "converged",
        iterations: None,
        limits: Limits::default(),
        new_overloads: 0,
        worse_overloads: 0,
        affected_branches: Vec::new(),
        new_voltage_violations: 0,
        islands: case.islands,
        lost_buses: case
            .unsupplied
            .iter()
            .map(|&b| net.bus(b).external_id)
            .collect(),
        lost_load_mw: lost_load * net.base_mva(),
        missing_generation_mw: 0.0,
        secure: false,
    };
    let state = match &case.result {
        Ok(sol) => {
            let (limits, state) = measure(
                net,
                sol,
                rules.overload_percent,
                (rules.loading, rules.outage_rating),
            );
            let (new, worse) = state.overloads(base);
            row.iterations = Some(sol.convergence.iterations);
            row.limits = limits;
            row.new_overloads = new.len();
            row.worse_overloads = worse.len();
            row.new_voltage_violations = state.new_voltage_violations(base);
            let mut affected = [new, worse].concat();
            affected.sort_by(|&a, &b| {
                let (a, b) = (state.loading[a], state.loading[b]);
                b.unwrap_or(0.0).total_cmp(&a.unwrap_or(0.0))
            });
            row.affected_branches = affected.iter().map(|k| k + 1).collect();
            let missing = missing_generation(net, sol) - missing_before;
            if missing > MISSING_MARGIN {
                row.missing_generation_mw = missing * net.base_mva();
            }
            row.secure =
                row.violations() == 0 && lost_load == 0.0 && row.missing_generation_mw == 0.0;
            Some(state)
        }
        Err(e) => {
            row.status = error_status(e);
            None
        }
    };
    (row, state)
}

/// How a screening treats and judges outages.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Rules {
    /// Loading in percent of rating A above which a branch counts as overloaded.
    pub overload_percent: f64,
    /// What covers the output of a lost generator.
    pub lost_generation: LostGeneration,
    /// How the loading of a branch is measured.
    pub loading: Loading,
    /// The rating that applies after an outage; the base case has rating A.
    pub outage_rating: Rating,
}

impl Default for Rules {
    fn default() -> Self {
        Self {
            overload_percent: OVERLOAD_PERCENT,
            lost_generation: LostGeneration::default(),
            loading: Loading::default(),
            outage_rating: Rating::default(),
        }
    }
}

/// Solves the base case and every outage.
///
/// # Errors
/// The base case has no solution, so there is nothing to compare with.
pub fn screen(
    net: &Network,
    outages: &OutageSet,
    rules: Rules,
    method: Method,
    options: &AcOptions,
    threads: usize,
) -> Result<Screening, PowerFlowError> {
    let (base, outages) = screen_map(
        net,
        outages,
        rules,
        method,
        options,
        threads,
        |_| (),
        |row, _| row,
    )?;
    Ok(Screening {
        base: base.0,
        outages,
    })
}

/// [`screen`], with `see_base` for the state of the base case and `map` for every
/// outage and its state, if it has a solution.
#[allow(clippy::too_many_arguments)]
fn screen_map<B, T: Send>(
    net: &Network,
    outages: &OutageSet,
    rules: Rules,
    method: Method,
    options: &AcOptions,
    threads: usize,
    see_base: impl FnOnce(&State) -> B,
    map: impl Fn(OutageRow, Option<&State>) -> T + Sync,
) -> Result<((Limits, B), Vec<T>), PowerFlowError> {
    let solution = match method {
        Method::AcNewtonRaphson => solve_ac(net, options),
        Method::Dc => solve_dc(net),
    }?;
    let judge = |rating| {
        measure(
            net,
            &solution,
            rules.overload_percent,
            (rules.loading, rating),
        )
    };
    // The base case has to keep rating A. What an outage adds is found on one rating.
    let (limits, mut base) = judge(Rating::A);
    if rules.outage_rating != Rating::A {
        base = judge(rules.outage_rating).1;
    }
    let seen = see_base(&base);
    let missing = missing_generation(net, &solution);
    let list = outages.outages(net);
    let share_from = (rules.lost_generation == LostGeneration::Share).then_some(&solution);
    let rows = screen_outages(net, &list, share_from, method, options, threads, |case| {
        let outage = (outages.name(case.index), &list[case.index]);
        let (row, state) = row(&case, outage, (&solution, &base, missing), rules);
        map(row, state.as_ref())
    });
    Ok(((limits, seen), rows))
}

/// One scenario of [`screen_scenarios`].
#[derive(Clone, Debug, PartialEq)]
pub struct ScenarioScreening {
    /// Limits in the base case of the scenario, and every outage.
    pub screening: Screening,
    /// For every branch, its highest loading (%) in the base case and after all
    /// outages, and the position of that outage, `None` for the base case. NaN
    /// without a rating, or if the branch is never in service.
    pub worst_loading: Vec<(f64, Option<usize>)>,
}

/// Screens the same outages in every scenario and calls `sink(index, result)` on
/// the calling thread, in no particular order. `threads = 0` uses all processors.
/// Every result is that of [`screen`] on the network with the set points of the
/// scenario.
///
/// # Panics
/// If a table of `scenarios` does not have `count` rows of the right width.
#[allow(clippy::too_many_arguments)]
pub fn screen_scenarios(
    net: &Network,
    scenarios: &Scenarios,
    outages: &OutageSet,
    rules: Rules,
    method: Method,
    options: &AcOptions,
    threads: usize,
    sink: impl FnMut(usize, Result<ScenarioScreening, PowerFlowError>),
) {
    let one = |net: &Network, threads: usize| {
        let nan = |loading: &Option<f64>| loading.unwrap_or(f64::NAN);
        let ((base, before), rows) = screen_map(
            net,
            outages,
            rules,
            method,
            options,
            threads,
            |state| state.loading.iter().map(nan).collect::<Vec<f64>>(),
            |row, state| (row, state.map(|s| s.loading.iter().map(nan).collect())),
        )?;
        let mut worst: Vec<(f64, Option<usize>)> = before.iter().map(|&l| (l, None)).collect();
        let mut kept = Vec::with_capacity(rows.len());
        for (i, (row, loading)) in rows.into_iter().enumerate() {
            let loading: Vec<f64> = loading.unwrap_or_default();
            for (worst, l) in worst.iter_mut().zip(loading) {
                if l > worst.0 || (worst.0.is_nan() && !l.is_nan()) {
                    *worst = (l, Some(i));
                }
            }
            kept.push(row);
        }
        Ok(ScenarioScreening {
            screening: Screening {
                base,
                outages: kept,
            },
            worst_loading: worst,
        })
    };
    map_scenarios(net, scenarios, threads, one, sink);
}

/// Runs a screening and returns its document, reproducibility record included,
/// next to the result itself.
pub fn run_screening(
    net: &Network,
    outages: &OutageSet,
    rules: Rules,
    method: Method,
    options: &AcOptions,
    threads: usize,
) -> (Value, Result<Screening, PowerFlowError>) {
    let result = screen(net, outages, rules, method, options, threads);
    let mut doc = json!({
        "format": FORMAT,
        "version": VERSION,
        "case": net.name,
        "method": method.as_str(),
    });
    match &result {
        Ok(s) => {
            let count = |f: fn(&OutageRow) -> bool| s.outages.iter().filter(|r| f(r)).count();
            let mut warnings: Vec<_> = validate(net).warnings().cloned().collect();
            warnings.extend(missing_ratings(net));
            doc["status"] = json!("converged");
            doc["base"] = json!(s.base);
            doc["summary"] = json!({
                "outages": s.outages.len(),
                "secure": count(|r| r.secure),
                "with_new_violations": count(|r| r.violations() > 0),
                "with_lost_load": count(|r| r.lost_load_mw != 0.0),
                "with_missing_generation": count(|r| r.missing_generation_mw != 0.0),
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
            "overload_percent": rules.overload_percent,
            "loading": rules.loading.as_str(),
            "outage_rating": rules.outage_rating.as_str(),
            "lost_generation": rules.lost_generation.as_str(),
            "tolerance_pu": options.tolerance_pu,
            "max_iterations": options.max_iterations,
            "initialization": options.initialization.as_str(),
            "enforce_q_limits": options.enforce_q_limits,
        }),
    );
    (doc, result)
}

/// The outages as CSV, in the order of the document. Several branches or buses
/// in one field are separated by spaces; generators count from 1.
pub fn outages_csv(net: &Network, screening: &Screening) -> String {
    let mut out = String::from(
        "branches,from_to,status,secure,max_loading_percent,max_loading_branch,overloads,\
         new_overloads,vm_min_pu,vm_min_bus,vm_max_pu,vm_max_bus,voltage_violations,\
         new_voltage_violations,islands,lost_buses,lost_load_mw,iterations,\
         generators,lost_generation_mw,name,worse_overloads,affected_branches,\
         missing_generation_mw\n",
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
            list(&r.generators),
            cell(r.lost_generation_mw),
            r.name.as_deref().map_or(String::new(), quoted),
            r.worse_overloads.to_string(),
            list(&r.affected_branches),
            r.missing_generation_mw.to_string(),
        ]
        .join(",");
        out.push('\n');
    }
    out
}

/// Text for a CSV field.
pub(crate) fn quoted(text: &str) -> String {
    if text.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text.to_string()
    }
}

/// What an outage takes out: the end buses of its branches and the buses of its
/// generators, such as `"69-70 + generator at 12"`, after its name if it has one.
pub fn label(net: &Network, row: &OutageRow) -> String {
    let generator = |&k: &usize| {
        let bus = net.generators()[k - 1].bus;
        let same = |g: &&openflux_core::Generator| g.bus == bus;
        // The number tells generators at one bus apart.
        let number = match net.generators().iter().filter(same).count() {
            1 => String::new(),
            _ => format!(" {k}"),
        };
        format!("generator{number} at {}", net.bus(bus).external_id)
    };
    let branches = row.branches.iter().map(|&k| ends(net, k));
    let parts: Vec<String> = branches
        .chain(row.generators.iter().map(generator))
        .collect();
    match &row.name {
        Some(name) => format!("{name} ({})", parts.join(" + ")),
        None => parts.join(" + "),
    }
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

type Study = (Network, OutageSet, Rules, Method, AcOptions);

fn parse(req: &ScreeningRequest) -> Result<Study, String> {
    let net = from_doc(&req.network).map_err(|e| e.to_string())?;
    let name = req.method.as_deref().unwrap_or("ac");
    let method = parse_method(name)
        .ok_or_else(|| format!("unknown method {name:?} (expected \"ac\" or \"dc\")"))?;
    let options = ac_options(&req.options)?;
    let outages = match &req.outages {
        None => OutageSet::Single,
        Some(value) => OutageSet::from_json(value, &net)?,
    };
    let overload = check_overload_percent(req.overload_percent.unwrap_or(OVERLOAD_PERCENT))?;
    let rules = Rules {
        overload_percent: overload,
        lost_generation: match &req.lost_generation {
            Some(name) => LostGeneration::from_name(name)?,
            None => LostGeneration::default(),
        },
        loading: match &req.loading {
            Some(name) => Loading::from_name(name)?,
            None => Loading::default(),
        },
        outage_rating: match &req.outage_rating {
            Some(name) => Rating::from_name(name, &net)?,
            None => Rating::default(),
        },
    };
    Ok((net, outages, rules, method, options))
}

/// Handles a request given as JSON text and returns JSON text. `threads = 0`
/// uses all processors; use 1 where there are no threads (WebAssembly).
pub fn handle_screening_json(text: &str, threads: usize) -> String {
    let request = serde_json::from_str::<ScreeningRequest>(text)
        .map_err(|e| format!("invalid request: {e}"))
        .and_then(|req| parse(&req));
    match request {
        Ok((net, outages, rules, method, options)) => {
            run_screening(&net, &outages, rules, method, &options, threads).0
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
    fn lost_load_is_what_the_load_drew_before_the_outage() {
        let zip = NET.replace(r#""p_mw":12.5}"#, r#""p_mw":12.5,"const_z_p_percent":100}"#);
        let text = format!(r#"{{"network":{zip}}}"#);
        let doc: Value = serde_json::from_str(&handle_screening_json(&text, 1)).unwrap();
        let lost = doc["outages"][3]["lost_load_mw"].as_f64().unwrap();
        assert!(lost > 11.0 && lost < 12.4, "{lost}");
        assert_eq!(doc["outages"][3]["secure"], false);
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
                   "with_lost_load": 1, "with_missing_generation": 0, "without_solution": 0})
        );
        let rows = doc["outages"].as_array().unwrap();
        // Without 1-3, all load flows over 1-2.
        assert_eq!(rows[1]["branches"], json!([2]));
        assert_eq!(rows[1]["max_loading_branch"], 1);
        assert_eq!(rows[1]["new_overloads"], 1);
        assert_eq!(rows[1]["worse_overloads"], 0);
        assert_eq!(rows[1]["affected_branches"], json!([1]));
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
    fn outages_can_be_judged_by_another_rating_than_the_base_case() {
        // Branch 1 gets a rating B with room for what the loss of branch 2 brings.
        let run = |b: f64, option: &str| -> Value {
            let net = NET.replacen(
                r#""rate_a_mva":60"#,
                &format!(r#""rate_a_mva":60,"rate_b_mva":{b}"#),
                1,
            );
            let text = handle_screening_json(&format!(r#"{{"network":{net}{option}}}"#), 1);
            serde_json::from_str(&text).unwrap()
        };
        let row = |doc: &Value, k: usize| doc["outages"][k].clone();
        let on_a = run(120.0, "");
        let overloads_1 = |k: &usize| row(&on_a, *k)["affected_branches"] == json!([1]);
        let k = (0..on_a["outages"].as_array().unwrap().len()).find(overloads_1);
        let k = k.expect("an outage that overloads branch 1 only");
        let on_b = run(120.0, r#","outage_rating":"b""#);
        assert_eq!(on_b["base"], on_a["base"]);
        assert_eq!(on_b["reproducibility"]["options"]["outage_rating"], "b");
        assert_eq!(row(&on_b, k)["new_overloads"], 0);
        // Half the percentage, as the rating is twice as high, or that of another branch.
        let percent = |doc: &Value| row(doc, k)["max_loading_percent"].as_f64().unwrap();
        assert!(percent(&on_b) >= percent(&on_a) / 2.0 - 1e-9);
        assert!(percent(&on_b) < percent(&on_a));
        // The same number as rating A changes nothing, and a missing rating is an error.
        let same = run(60.0, r#","outage_rating":"b""#);
        assert_eq!(same["outages"], run(60.0, "")["outages"]);
        for wrong in ["c", "d"] {
            let doc = run(60.0, &format!(r#","outage_rating":"{wrong}""#));
            assert_eq!(doc["status"], "bad_request");
        }
    }

    #[test]
    fn loading_by_current_is_the_power_over_the_voltage() {
        let net = from_doc(&serde_json::from_str(NET).unwrap()).unwrap();
        let sol = solve_ac(&net, &AcOptions::default()).unwrap();
        for k in 0..net.branches().len() {
            let (br, f) = (&net.branches()[k], &sol.branch_flows[k]);
            let end = |p: f64, q: f64, bus: openflux_core::BusId| {
                p.hypot(q) * net.base_mva() / sol.vm_pu[bus.index()]
            };
            let current =
                end(f.p_from_pu, f.q_from_pu, br.from).max(end(f.p_to_pu, f.q_to_pu, br.to));
            let expected = br.rate_a_mva.map(|r| 100.0 * current / r);
            let got = Loading::Current.percent(&net, &sol, k, Rating::A);
            assert_eq!(got.is_some(), expected.is_some());
            assert!((got.unwrap_or(0.0) - expected.unwrap_or(0.0)).abs() < 1e-9);
        }
        let [power, current] = ["power", "current"].map(|basis| {
            let doc = run(&format!(r#","loading":"{basis}""#));
            assert_eq!(doc["reproducibility"]["options"]["loading"], basis);
            doc["outages"].clone()
        });
        assert_ne!(power, current);
        let wrong = run(r#","loading":"heat""#);
        assert_eq!(wrong["status"], "bad_request");
    }

    #[test]
    fn worse_overloads_are_counted_apart_from_new_ones() {
        // With this limit the base case already has the overload of branch 1.
        let run = |limit: f64| -> Value {
            let request = format!(r#"{{"network":{NET},"overload_percent":{limit}}}"#);
            serde_json::from_str(&handle_screening_json(&request, 1)).unwrap()
        };
        let base = run(100.0)["base"]["max_loading_percent"].as_f64().unwrap();
        let doc = run(base - 0.01);
        assert_eq!(doc["base"]["overloads"], 1);
        let rows = doc["outages"].as_array().unwrap();
        let count = |name: &str| rows.iter().map(|r| r[name].as_u64().unwrap()).sum::<u64>();
        assert!(count("worse_overloads") > 0, "{doc}");
        for row in rows {
            let both =
                row["new_overloads"].as_u64().unwrap() + row["worse_overloads"].as_u64().unwrap();
            assert_eq!(
                row["affected_branches"].as_array().unwrap().len() as u64,
                both
            );
            assert!(both == 0 || row["secure"] == false);
        }
    }

    #[test]
    fn a_branch_can_have_its_own_loading_limit() {
        // The same limits as loadings of the rating and as smaller ratings.
        let own = NET.replace(
            r#""rate_a_mva":90"#,
            r#""rate_a_mva":90,"max_loading_percent":50"#,
        );
        let smaller = NET.replace(r#""rate_a_mva":90"#, r#""rate_a_mva":45"#);
        let run = |net: &str, percent: f64| -> Value {
            let text = format!(r#"{{"network":{net},"overload_percent":{percent}}}"#);
            serde_json::from_str(&handle_screening_json(&text, 1)).unwrap()
        };
        let mut found = 0;
        for percent in [60.0, 100.0, 120.0] {
            let (a, b) = (run(&own, percent), run(&smaller, percent));
            assert_eq!(a["base"]["overloads"], b["base"]["overloads"]);
            for (a, b) in std::iter::zip(
                a["outages"].as_array().unwrap(),
                b["outages"].as_array().unwrap(),
            ) {
                assert_eq!(a["new_overloads"], b["new_overloads"], "{percent}");
                found += a["new_overloads"].as_u64().unwrap();
            }
        }
        assert!(found > 0);
        // The loading itself stays that of the rating.
        let loading = |net: &str| run(net, 100.0)["base"]["max_loading_percent"].clone();
        assert_eq!(loading(&own), loading(NET));
    }

    #[test]
    fn a_network_without_ratings_gets_a_warning() {
        let warned = |net: &str| {
            let text = handle_screening_json(&format!(r#"{{"network":{net}}}"#), 1);
            text.contains("no_branch_ratings")
        };
        assert!(!warned(NET));
        let mut net: Value = serde_json::from_str(NET).unwrap();
        for branch in net["branches"].as_array_mut().unwrap() {
            branch.as_object_mut().unwrap().remove("rate_a_mva");
        }
        assert!(warned(&net.to_string()));
    }

    #[test]
    fn severity_puts_failures_first_then_violations_then_lost_load() {
        let doc: ScreeningRequest =
            serde_json::from_str(&format!(r#"{{"network":{NET}}}"#)).unwrap();
        let (net, set, rules, method, options) = parse(&doc).unwrap();
        let mut s = screen(&net, &set, rules, method, &options, 1).unwrap();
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

    /// Two generators and a load at the corners of a triangle.
    const TWO: &str = r#"{"format":"openflux.network","version":0,"base_mva":100,
      "buses":[{"id":1,"kind":"slack","base_kv":110},{"id":2,"kind":"pv","base_kv":110},
               {"id":3,"kind":"pq","base_kv":110}],
      "branches":[{"from":1,"to":2,"r_pu":0.01,"x_pu":0.1},
                  {"from":1,"to":3,"r_pu":0.01,"x_pu":0.1},
                  {"from":2,"to":3,"r_pu":0.01,"x_pu":0.1,"rate_a_mva":30}],
      "generators":[{"bus":1,"p_mw":0,"p_max_mw":100},{"bus":2,"p_mw":40,"p_max_mw":60}],
      "loads":[{"bus":3,"p_mw":50}]}"#;

    fn two(extra: &str) -> Value {
        let text = format!(r#"{{"network":{TWO}{extra}}}"#);
        serde_json::from_str(&handle_screening_json(&text, 1)).unwrap()
    }

    #[test]
    fn generators_and_named_outages() {
        let all = two(r#","outages":"all""#);
        assert_eq!(all["summary"]["outages"], 5);
        assert!(all["outages"][0].get("generators").is_none());
        // Without the slack generator the other one takes over.
        let slack = &all["outages"][3];
        assert_eq!(slack["generators"], json!([1]));
        assert_eq!(slack["status"], "converged");
        assert_eq!(slack["branches"], json!([]));
        assert_eq!(all["outages"][4]["lost_generation_mw"], 40.0);
        let same = two(r#","outages":"generators""#);
        assert_eq!(same["outages"][0], *slack);

        let list = two(r#","lost_generation":"slack","outages":[[1],
               {"name":"Unit 2, with a line","branches":[1],"generators":[2,2]}]"#);
        assert_eq!(list["outages"][0]["branches"], json!([1]));
        let named = &list["outages"][1];
        assert_eq!(named["name"], "Unit 2, with a line");
        assert_eq!(named["lost_generation_mw"], 40.0);
        // The only branch with a rating no longer carries anything.
        assert!(named["max_loading_percent"].as_f64().unwrap() < 1e-6);
        let options = &list["reproducibility"]["options"];
        assert_eq!(options["lost_generation"], "slack");
        let options = &all["reproducibility"]["options"];
        assert_eq!(options["lost_generation"], "share");

        // Without any generator there is nothing to solve, and all load is lost.
        let none = two(r#","outages":[{"generators":[1,2]}]"#);
        assert_eq!(none["outages"][0]["lost_load_mw"], 50.0);
        assert_eq!(none["outages"][0]["secure"], false);

        for (wrong, message) in [
            (
                r#""outages":[{"generators":[3]}]"#,
                "outage 1: there is no generator 3; they count from 1 to 2",
            ),
            (
                r#""outages":[[1],[9]]"#,
                "outage 2: there is no branch 9; they count from 1 to 3",
            ),
            (
                r#""outages":[{"branch":[1]}]"#,
                "outage 1: unknown field `branch`",
            ),
            (
                r#""outages":"everything""#,
                "unknown outages \"everything\"",
            ),
            (r#""outages":3"#, "outages must be a name or a list"),
            (
                r#""lost_generation":"none""#,
                "unknown lost_generation \"none\"",
            ),
        ] {
            let doc = two(&format!(",{wrong}"));
            assert_eq!(doc["status"], "bad_request");
            let said = doc["error"]["message"].as_str().unwrap();
            assert!(said.contains(message), "{said}");
        }
    }

    #[test]
    fn an_outage_without_enough_generation_is_not_secure() {
        // 50 MW of load: unit 2 alone can supply it with 60 MW, but not with 40.
        let doc = two(",\"outages\":\"generators\"");
        assert_eq!(doc["outages"][0]["missing_generation_mw"], 0.0);
        let small = TWO.replace("\"p_max_mw\":60", "\"p_max_mw\":40");
        for rule in ["share", "slack"] {
            let text = format!(
                r#"{{"network":{small},"outages":"generators","lost_generation":"{rule}"}}"#
            );
            let doc: Value = serde_json::from_str(&handle_screening_json(&text, 1)).unwrap();
            let row = &doc["outages"][0];
            assert_eq!(row["status"], "converged");
            let missing = row["missing_generation_mw"].as_f64().unwrap();
            assert!((10.0..11.0).contains(&missing), "{missing}"); // with the losses
            assert_eq!(row["secure"], false);
            assert_eq!(doc["outages"][1]["missing_generation_mw"], 0.0);
            assert_eq!(doc["summary"]["with_missing_generation"], 1);
        }
        // Without lines 1-2 and 1-3, unit 2 has to supply the load by itself.
        let text = format!(r#"{{"network":{small},"outages":[[1,2]]}}"#);
        let doc: Value = serde_json::from_str(&handle_screening_json(&text, 1)).unwrap();
        assert_eq!(doc["outages"][0]["islands"], 2);
        assert!(doc["outages"][0]["missing_generation_mw"].as_f64().unwrap() > 10.0);
    }

    #[test]
    fn every_scenario_is_the_screening_of_its_network() {
        let text = include_str!("../../../validation/cases/pglib/pglib_opf_case14_ieee.m");
        let net = crate::matpower::parse(text)
            .unwrap()
            .to_network("case14")
            .unwrap();
        let factors = [0.6, 1.0, 1.4, 40.0];
        let of = |f: f64| net.loads().iter().map(move |l| f * l.p_pu);
        let scenarios = Scenarios {
            count: factors.len(),
            load_p_pu: Some(factors.iter().flat_map(|&f| of(f)).collect()),
            ..Scenarios::default()
        };
        let (rules, options) = (Rules::default(), AcOptions::default());
        let method = Method::AcNewtonRaphson;
        for threads in [1, 3] {
            let mut seen = 0;
            let check = |s: usize, result: Result<ScenarioScreening, PowerFlowError>| {
                seen += 1;
                let mut alone = net.clone();
                for (k, p) in of(factors[s]).enumerate() {
                    alone.load_mut(openflux_core::LoadId::new(k)).p_pu = p;
                }
                let expected = screen(&alone, &OutageSet::All, rules, method, &options, 1);
                assert_eq!(expected.is_ok(), factors[s] < 40.0);
                let Ok(expected) = expected else {
                    assert!(result.is_err());
                    return;
                };
                let result = result.unwrap();
                assert_eq!(result.screening, expected);
                let highest = expected.outages.iter().map(|r| &r.limits);
                let highest = highest
                    .chain([&expected.base])
                    .filter_map(|l| l.max_loading_percent)
                    .fold(0.0, f64::max);
                let (k, worst) = (0..result.worst_loading.len())
                    .map(|k| (k, result.worst_loading[k]))
                    .max_by(|a, b| a.1.0.total_cmp(&b.1.0))
                    .unwrap();
                assert_eq!(worst.0, highest);
                let row = &expected.outages[worst.1.unwrap()];
                assert_eq!(row.limits.max_loading_branch, Some(k + 1));
            };
            let set = OutageSet::All;
            screen_scenarios(
                &net, &scenarios, &set, rules, method, &options, threads, check,
            );
            assert_eq!(seen, factors.len());
        }
    }

    #[test]
    fn labels_and_csv_of_named_outages() {
        let text = format!(
            r#"{{"network":{TWO},"outages":[{{"name":"Unit 2, with a line","branches":[3],"generators":[2]}}]}}"#
        );
        let (net, set, rules, method, options) =
            parse(&serde_json::from_str(&text).unwrap()).unwrap();
        let s = screen(&net, &set, rules, method, &options, 1).unwrap();
        assert_eq!(
            label(&net, &s.outages[0]),
            "Unit 2, with a line (2-3 + generator at 2)"
        );
        let csv = outages_csv(&net, &s);
        assert!(
            csv.trim_end()
                .ends_with(",2,40,\"Unit 2, with a line\",0,,0"),
            "{csv}"
        );
    }
}
