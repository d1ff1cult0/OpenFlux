//! Connection capacity over JSON: the `openflux.capacity-request` and
//! `openflux.capacity-result` documents, version 0.
//!
//! ```json
//! { "network": { ...openflux.network document... },
//!   "direction": "generation" | "load",
//!   "q_per_p": 0,
//!   "max_mw": 500,
//!   "buses": [4, 7],
//!   "balance": "slack" | "share",
//!   "outages": "none" | "branches" | ... (as for a screening),
//!   "overload_percent": 100,
//!   "loading": "power" | "current",
//!   "outage_rating": "a" | "b" | "c",
//!   "options": { ...as for a power flow... } }
//! ```
//!
//! For one bus at a time: how much generation or load can be connected there before
//! a limit is violated that the network keeps without it? Every answer is found
//! with full AC power flows. The power is first doubled from a small value until a
//! violation occurs, and the last step is then halved until the answer is known
//! within [`RELATIVE_TOLERANCE`]. The power reported was solved, and kept all
//! limits.
//!
//! With outages, the same must hold after each of them, compared with that outage
//! without the addition, and the power reported was solved in all of them. What an
//! outage violates by itself is not held against the bus. An outage that separates the bus from its slack bus is not counted either:
//! whatever is connected there is lost with it, or left with an island of its own.

use std::ops::Range;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use openflux_core::topology::islands;
use openflux_core::{BusId, BusKind, GenId, Load, LoadId, Network, missing_ratings, validate};
use openflux_solver::balance::share;
use openflux_solver::batch::{
    Outage, Prepared, Scenarios, map_scenarios, parallel_map, screen_outages,
};
use openflux_solver::{AcOptions, Method, PowerFlowError, PowerFlowSolution, solve_ac};

use crate::api::{RequestOptions, ac_options, fnv1a64, reproducibility_record};
use crate::json::{NetworkDoc, from_doc};
use crate::results::{error_parts, issues_json};
use crate::screening::{
    Loading, LostGeneration, MISSING_MARGIN, NamedOutage, OVERLOAD_PERCENT, OutageSet, Rating,
    State, VOLTAGE_MARGIN, check_overload_percent, ends, measure, missing_generation, quoted,
};

/// Format identifier of the result document.
pub const FORMAT: &str = "openflux.capacity-result";
/// Current format version.
pub const VERSION: u32 = 0;

/// Largest relative difference between the power reported and one that violates a
/// limit.
pub const RELATIVE_TOLERANCE: f64 = 1e-3;
/// A voltage that is outside its range without the addition may move this much
/// further away (pu), as an overload may grow by a few percentage points.
pub const WORSE_VOLTAGE: f64 = 0.005;
/// Powers below this part of the largest one considered are not told apart from 0.
const SMALLEST_PART: f64 = 1e-5;
/// The first power tried is the largest one divided by 2 to this power.
const DOUBLINGS: i32 = 7;
/// Number of outages that are tried first; every later group is about as large as all
/// before it together.
const FIRST_GROUP: usize = 6;

/// A request for connection capacities.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct CapacityRequest {
    /// The network as it is.
    pub network: NetworkDoc,
    /// `"generation"` (default) or `"load"`.
    #[serde(default)]
    pub direction: Option<String>,
    /// Reactive power that comes with every MW: produced by generation, consumed
    /// by a load. Default 0.
    #[serde(default)]
    pub q_per_p: Option<f64>,
    /// Largest power considered (MW). Default: the load of the whole network.
    #[serde(default)]
    pub max_mw: Option<f64>,
    /// Numbers of the buses. Default: all of them.
    #[serde(default)]
    pub buses: Option<Vec<u64>>,
    /// What compensates the addition: `"slack"` (default) or `"share"`, see
    /// [`Balance`].
    #[serde(default)]
    pub balance: Option<String>,
    /// `"none"` (default), or outages that have to be survived too, as
    /// [`OutageSet::from_json`] reads them.
    #[serde(default)]
    pub outages: Option<Value>,
    /// Loading (% of rating A) above which a branch counts as overloaded.
    #[serde(default)]
    pub overload_percent: Option<f64>,
    /// How a loading is measured, see [`Loading`].
    #[serde(default)]
    pub loading: Option<String>,
    /// The rating that applies after an outage, `"a"` (default), `"b"` or `"c"`, see
    /// [`Rating`].
    #[serde(default)]
    pub outage_rating: Option<String>,
    /// Solver options, as for a power flow.
    #[serde(default)]
    pub options: RequestOptions,
}

/// What is connected.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum Direction {
    /// A power plant.
    #[default]
    Generation,
    /// A consumer.
    Load,
}

/// What compensates the power of an addition.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum Balance {
    /// The slack bus, as in a plain power flow. For a distribution network that is the
    /// grid above it.
    #[default]
    Slack,
    /// All generators in the same part of the network, in proportion to the room each
    /// has up to its limit. The slack bus covers the change in losses.
    Share,
}

impl Direction {
    /// Name in requests and records.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Generation => "generation",
            Self::Load => "load",
        }
    }

    /// Reads a name.
    ///
    /// # Errors
    /// There is no such direction.
    pub fn from_name(name: &str) -> Result<Self, String> {
        [Self::Generation, Self::Load]
            .into_iter()
            .find(|d| d.as_str() == name)
            .ok_or_else(|| {
                format!("unknown direction {name:?} (expected \"generation\" or \"load\")")
            })
    }
}

impl Balance {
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
            .find(|b| b.as_str() == name)
            .ok_or_else(|| format!("unknown balance {name:?} (expected \"slack\" or \"share\")"))
    }
}

/// What to connect, and what counts as a violation.
#[derive(Clone, Debug, PartialEq)]
pub struct Study {
    /// What is connected.
    pub direction: Direction,
    /// Reactive power per MW, see [`CapacityRequest::q_per_p`].
    pub q_per_p: f64,
    /// Largest power considered (MW); `None` for the load of the network.
    pub max_mw: Option<f64>,
    /// Numbers of the buses; `None` for all.
    pub buses: Option<Vec<u64>>,
    /// What compensates the addition.
    pub balance: Balance,
    /// Outages that have to be survived too.
    pub outages: Option<OutageSet>,
    /// Loading in percent of rating A above which a branch counts as overloaded.
    pub overload_percent: f64,
    /// How the loading of a branch is measured.
    pub loading: Loading,
    /// The rating that applies after an outage. With everything in service it is A.
    pub outage_rating: Rating,
}

impl Default for Study {
    fn default() -> Self {
        Self {
            direction: Direction::default(),
            q_per_p: 0.0,
            max_mw: None,
            buses: None,
            balance: Balance::default(),
            outages: None,
            overload_percent: OVERLOAD_PERCENT,
            loading: Loading::default(),
            outage_rating: Rating::default(),
        }
    }
}

/// The violation that ends the search at a bus.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Reason {
    /// A branch (1-based position in the network) would be overloaded.
    Loading {
        /// The branch.
        branch: usize,
    },
    /// The voltage of a bus would leave its range, or move clearly further outside.
    Voltage {
        /// Number of the bus.
        bus: u64,
        /// Its voltage (pu) just beyond the capacity.
        vm_pu: f64,
    },
    /// The generators would have to go beyond their limits.
    Generation,
    /// The power flow would have no solution.
    NoSolution,
}

/// The capacity of one bus.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct BusCapacity {
    /// Number of the bus.
    pub bus: u64,
    /// The largest power (MW) without a new violation.
    pub max_mw: f64,
    /// What a little more would violate; `None` if nothing does up to the largest
    /// power considered.
    pub limit: Option<Reason>,
    /// The outage (1-based position in the list) in which that happens; `None` with
    /// everything in service.
    pub outage: Option<usize>,
}

/// A finished study.
#[derive(Clone, Debug, PartialEq)]
pub struct Capacities {
    /// One row per bus, in the order asked for or of the network.
    pub buses: Vec<BusCapacity>,
    /// Largest power considered (MW).
    pub max_mw: f64,
    /// The outages, in the order that [`BusCapacity::outage`] counts.
    pub outages: Vec<NamedOutage>,
    /// Positions of outages without a solution, with or without an addition.
    /// They set no limit.
    pub unsolved: Vec<usize>,
}

/// Generation (pu) below the sum of the lower limits in parts of the network.
fn surplus_generation(net: &Network, sol: &PowerFlowSolution) -> f64 {
    let islands = islands(net);
    let mut below = vec![0.0; islands.islands.len()];
    for (g, p) in net.generators().iter().zip(&sol.gen_p_pu) {
        if let (true, Some(i)) = (g.in_service, islands.island_of[g.bus.index()]) {
            below[i] += g.p_min_pu - p;
        }
    }
    below.iter().map(|b| b.max(0.0)).fold(0.0, |sum, b| sum + b)
}

/// One state of the network, in which additions are tried.
struct Trial<'a> {
    study: &'a Study,
    /// The rating that applies in this state.
    rating: Rating,
    options: &'a AcOptions,
    prepared: Prepared,
    /// Without an addition.
    before: State,
    before_solution: &'a PowerFlowSolution,
    missing: f64,
    surplus: f64,
    island_of: Vec<Option<usize>>,
    /// The first of the loads that stand for additions, one per bus.
    first_load: usize,
}

impl<'a> Trial<'a> {
    fn new(
        net: &Network,
        solution: &'a PowerFlowSolution,
        prepared: Prepared,
        (study, rating): (&'a Study, Rating),
        options: &'a AcOptions,
        first_load: usize,
    ) -> Self {
        Self {
            study,
            rating,
            options,
            prepared,
            before: measure(
                net,
                solution,
                study.overload_percent,
                (study.loading, rating),
            )
            .1,
            before_solution: solution,
            missing: missing_generation(net, solution),
            surplus: surplus_generation(net, solution),
            island_of: islands(net).island_of,
            first_load,
        }
    }

    /// Lets the other generators compensate `power` (pu) of additional load at `bus`.
    /// Returns whether they have room for it.
    fn compensate(&self, net: &mut Network, bus: BusId, power: f64) -> bool {
        let island = self.island_of[bus.index()];
        let others: Vec<usize> = (0..net.generators().len())
            .filter(|&k| {
                let g = &net.generators()[k];
                g.in_service && self.island_of[g.bus.index()] == island
            })
            .collect();
        let now = |k: usize| self.before_solution.gen_p_pu[k];
        let room: Vec<f64> = others
            .iter()
            .map(|&k| {
                let g = &net.generators()[k];
                if power > 0.0 {
                    (g.p_max_pu - now(k)).max(0.0)
                } else {
                    (now(k) - g.p_min_pu).max(0.0)
                }
            })
            .collect();
        let Ok(shares) = share(power, &room) else {
            return false;
        };
        for (&k, extra) in others.iter().zip(shares) {
            net.generator_mut(GenId::new(k)).p_pu = now(k) + extra;
        }
        true
    }

    /// The violation that `power` (pu) at a bus causes. `net` gets its set points back.
    fn violation(&self, net: &mut Network, index: usize, bus: BusId, power: f64) -> Option<Reason> {
        let sign = match self.study.direction {
            Direction::Generation => -1.0,
            Direction::Load => 1.0,
        };
        let load = LoadId::new(self.first_load + index);
        net.load_mut(load).p_pu = sign * power;
        net.load_mut(load).q_pu = sign * power * self.study.q_per_p;
        let share = self.study.balance == Balance::Share;
        let generators = if share {
            net.generators().iter().map(|g| g.p_pu).collect()
        } else {
            Vec::new()
        };
        let reason = if share && !self.compensate(net, bus, sign * power) {
            Some(Reason::Generation)
        } else {
            self.judge(net)
        };
        net.load_mut(load).p_pu = 0.0;
        net.load_mut(load).q_pu = 0.0;
        for (k, p) in generators.into_iter().enumerate() {
            net.generator_mut(GenId::new(k)).p_pu = p;
        }
        reason
    }

    fn judge(&self, net: &Network) -> Option<Reason> {
        let Ok(solution) = self.prepared.solve(net, self.options) else {
            return Some(Reason::NoSolution);
        };
        if missing_generation(net, &solution) > self.missing + MISSING_MARGIN
            || surplus_generation(net, &solution) > self.surplus + MISSING_MARGIN
        {
            return Some(Reason::Generation);
        }
        let (_, state) = measure(
            net,
            &solution,
            self.study.overload_percent,
            (self.study.loading, self.rating),
        );
        let (new, worse) = state.overloads(&self.before);
        let loading = |k: usize| state.loading[k].unwrap_or(0.0) / state.limit[k];
        let heaviest = new
            .into_iter()
            .chain(worse)
            .max_by(|&a, &b| loading(a).total_cmp(&loading(b)).then(b.cmp(&a)));
        if let Some(k) = heaviest {
            return Some(Reason::Loading { branch: k + 1 });
        }
        // Of several buses, the one furthest beyond what it may have.
        (0..net.buses().len())
            .filter(|&i| state.voltage_violated[i])
            .filter_map(|i| {
                let bus = &net.buses()[i];
                let (now, was) = (solution.vm_pu[i], self.before_solution.vm_pu[i]);
                let beyond = |outside: f64, before: f64| {
                    let allowed = if before > VOLTAGE_MARGIN {
                        before + WORSE_VOLTAGE
                    } else {
                        VOLTAGE_MARGIN
                    };
                    outside - allowed
                };
                let low = beyond(bus.vm_min_pu - now, bus.vm_min_pu - was);
                let high = beyond(now - bus.vm_max_pu, was - bus.vm_max_pu);
                Some((i, low.max(high))).filter(|x| x.1 > 0.0)
            })
            .max_by(|a, b| a.1.total_cmp(&b.1).then(b.0.cmp(&a.0)))
            .map(|(i, _)| Reason::Voltage {
                bus: net.buses()[i].external_id,
                vm_pu: solution.vm_pu[i],
            })
    }

    /// Halves the range from 0 or more to `range.end` (pu) until the last power that
    /// keeps the limits is known, and returns it and what follows on it. The start of
    /// the range keeps the limits; `known`, which is not above its end, violates one for
    /// the given reason, and so does everything above it.
    fn narrow(
        &self,
        net: &mut Network,
        (index, bus): (usize, BusId),
        range: Range<f64>,
        (known, mut reason): (f64, Reason),
        smallest: f64,
    ) -> (f64, Reason) {
        let Range {
            start: mut fits,
            end: mut too_much,
        } = range;
        while too_much - fits > (RELATIVE_TOLERANCE * too_much).max(smallest) {
            let middle = 0.5 * (fits + too_much);
            if middle >= known {
                too_much = middle;
                continue;
            }
            match self.violation(net, index, bus, middle) {
                Some(r) => (too_much, reason) = (middle, r),
                None => fits = middle,
            }
        }
        (fits, reason)
    }
}

/// The largest power considered (pu): that of the study, or the load of the network.
fn largest_power(net: &Network, study: &Study) -> f64 {
    let loads = net.loads().iter().filter(|l| l.in_service);
    let total = loads.fold(0.0, |sum, l| sum + l.p_pu.max(0.0));
    match study.max_mw {
        Some(mw) => mw / net.base_mva(),
        None if total > 0.0 => total,
        None => 1.0,
    }
}

/// The buses of the study: those asked for, or all that are not isolated.
fn study_buses(net: &Network, study: &Study) -> Vec<BusId> {
    match &study.buses {
        Some(numbers) => numbers
            .iter()
            .map(|&n| net.bus_by_external_id(n).expect("the bus exists"))
            .collect(),
        None => (0..net.buses().len())
            .map(BusId::new)
            .filter(|&b| net.bus(b).kind != BusKind::Isolated)
            .collect(),
    }
}

/// Takes over what is lower than the answers so far; `rows` has one entry per open bus.
fn keep_lowest(
    found: &mut [(f64, Option<Reason>, Option<usize>)],
    open: &[usize],
    rows: Vec<Option<(f64, Reason)>>,
    outage: Option<usize>,
) {
    for (&i, row) in open.iter().zip(rows) {
        if let Some((fits, reason)) = row.filter(|r| r.0 < found[i].0) {
            found[i] = (fits, Some(reason), outage);
        }
    }
}

/// Finds the capacity of every bus of the study.
///
/// # Errors
/// The network as it is has no solution.
///
/// # Panics
/// If a bus of the study is not in the network; [`parse`](handle_capacity_json) checks that.
pub fn capacities(
    net: &Network,
    study: &Study,
    options: &AcOptions,
    threads: usize,
) -> Result<Capacities, PowerFlowError> {
    let base = net.base_mva();
    let largest = largest_power(net, study);
    let smallest = SMALLEST_PART * largest;
    let buses = study_buses(net, study);
    // One load per bus stands for the addition, so that the structure stays the same.
    let mut net = net.clone();
    let first_load = net.loads().len();
    for &bus in &buses {
        net.add_load(Load::new(bus, 0.0, 0.0))
            .expect("the bus is in the network");
    }
    let net = net;

    let solution = solve_ac(&net, options)?;
    let whole = islands(&net);
    // The slack bus that supplies each bus of the study with everything in service.
    let source: Vec<Option<usize>> = buses
        .iter()
        .map(|b| {
            let part = &whole.islands[whole.island_of[b.index()]?];
            let slack = |b: &&BusId| solution.bus_kinds[b.index()] == BusKind::Slack;
            part.iter().find(slack).map(|b| b.index())
        })
        .collect();
    let prepared = Prepared::new(&net, &solution, options)?;
    let normal = (study, Rating::A);
    let trial = Trial::new(&net, &solution, prepared, normal, options, first_load);
    let mut found: Vec<(f64, Option<Reason>, Option<usize>)> =
        parallel_map(buses.len(), threads, |i| {
            let (net, bus) = (&mut net.clone(), buses[i]);
            if trial.island_of[bus.index()].is_none() {
                return (0.0, Some(Reason::NoSolution), None);
            }
            let mut fits = 0.0;
            for k in (0..=DOUBLINGS).rev() {
                let power = largest / f64::from(1 << k);
                if let Some(reason) = trial.violation(net, i, bus, power) {
                    let (fits, reason) =
                        trial.narrow(net, (i, bus), fits..power, (power, reason), smallest);
                    return (fits, Some(reason), None);
                }
                fits = power;
            }
            (fits, None, None)
        });

    let mut list = Vec::new();
    let mut unsolved = Vec::new();
    if let Some(set) = &study.outages {
        let outages: Vec<Outage> = set.outages(&net);
        // Every answer is tried in every outage. One that is lowered is a power that the
        // other outages have not seen, so it goes round again until nothing changes.
        let mut open: Vec<usize> = (0..buses.len()).filter(|&i| found[i].0 > 0.0).collect();
        let mut first = true;
        // The powers that every group of outages has seen last, per bus.
        let mut tried: Vec<Vec<f64>> = Vec::new();
        while first || !open.is_empty() {
            let before: Vec<f64> = found.iter().map(|f| f.0).collect();
            // What is left at a bus in one state, if that is less than `now`, the lowest
            // answer so far. All answers of a round halve the same range, so that they do
            // not depend on the order of the outages.
            let lower = |trial: &Trial<'_>, net: &mut Network, i: usize, now: f64| {
                let reason = trial.violation(net, i, buses[i], now)?;
                let (at, range) = ((i, buses[i]), 0.0..before[i]);
                Some(trial.narrow(net, at, range, (now, reason), smallest))
            };
            if !first {
                let rows = parallel_map(open.len(), threads, |at| {
                    lower(&trial, &mut net.clone(), open[at], before[open[at]])
                });
                keep_lowest(&mut found, &open, rows, None);
            }
            // In groups that grow, since the answers of one spare the next much of the search.
            let mut done = 0;
            for number in 0.. {
                if done == outages.len() {
                    break;
                }
                let group = done..outages.len().min(2 * done + FIRST_GROUP);
                let now: Vec<f64> = found.iter().map(|f| f.0).collect();
                done = group.end;
                if first {
                    tried.push(vec![f64::NAN; buses.len()]);
                }
                let seen = std::mem::replace(&mut tried[number], now.clone());
                let asked = |i: usize| now[i] > 0.0 && now[i] != seen[i];
                if !first && !open.iter().any(|&i| asked(i)) {
                    continue;
                }
                let rows = screen_outages(
                    &net,
                    &outages[group.clone()],
                    Some(&solution),
                    Method::AcNewtonRaphson,
                    options,
                    threads,
                    |mut case| {
                        let prepared = case.prepare(options)?;
                        let solution = case.result.as_ref().ok()?;
                        let trial = Trial::new(
                            case.network,
                            solution,
                            prepared,
                            (study, study.outage_rating),
                            options,
                            first_load,
                        );
                        let mut net = case.network.clone();
                        let connected = |i: usize| {
                            let part = trial.island_of[buses[i].index()];
                            part.is_some() && source[i].is_some_and(|s| part == trial.island_of[s])
                        };
                        let row = open.iter().map(|&i| {
                            if asked(i) && connected(i) {
                                lower(&trial, &mut net, i, now[i])
                            } else {
                                None
                            }
                        });
                        Some(row.collect::<Vec<_>>())
                    },
                );
                for (k, row) in group.clone().zip(rows) {
                    match row {
                        Some(row) => keep_lowest(&mut found, &open, row, Some(k + 1)),
                        None if first => unsolved.push(k + 1),
                        None => {}
                    }
                }
            }
            open.retain(|&i| found[i].0 < before[i] && found[i].0 > 0.0);
            first = false;
        }
        let name = |(k, outage)| NamedOutage {
            name: set.name(k),
            outage,
        };
        list = outages.into_iter().enumerate().map(name).collect();
    }
    let row = |(&bus, (fits, limit, outage)): (&BusId, (f64, Option<Reason>, Option<usize>))| {
        BusCapacity {
            bus: net.bus(bus).external_id,
            max_mw: fits * base,
            limit,
            outage,
        }
    };
    Ok(Capacities {
        buses: buses.iter().zip(found).map(row).collect(),
        max_mw: largest * base,
        outages: list,
        unsolved,
    })
}

/// Finds the capacities in every scenario, such as every hour of a year, and calls
/// `sink(index, result)` on the calling thread, in no particular order. `threads = 0`
/// uses all processors. Every result is that of [`capacities`] on the network with the
/// set points of the scenario. Without [`Study::max_mw`], the largest power
/// considered is the load of `net` in all of them.
///
/// Returns the numbers of the buses, in the order of the rows of every result.
///
/// # Panics
/// If a table of `scenarios` does not have `count` rows of the right width, or a bus
/// of the study is not in the network.
pub fn capacity_scenarios(
    net: &Network,
    scenarios: &Scenarios,
    study: &Study,
    options: &AcOptions,
    threads: usize,
    sink: impl FnMut(usize, Result<Capacities, PowerFlowError>),
) -> Vec<u64> {
    let study = Study {
        max_mw: Some(largest_power(net, study) * net.base_mva()),
        ..study.clone()
    };
    let one = |net: &Network, threads: usize| capacities(net, &study, options, threads);
    map_scenarios(net, scenarios, threads, one, sink);
    let buses = study_buses(net, &study).into_iter();
    buses.map(|b| net.bus(b).external_id).collect()
}

/// Runs a study and returns its document, reproducibility record included, next to
/// the result itself.
pub fn run_capacity(
    net: &Network,
    study: &Study,
    options: &AcOptions,
    threads: usize,
) -> (Value, Result<Capacities, PowerFlowError>) {
    let result = capacities(net, study, options, threads);
    let mut doc = json!({
        "format": FORMAT,
        "version": VERSION,
        "case": net.name,
        "method": Method::AcNewtonRaphson.as_str(),
        "direction": study.direction.as_str(),
    });
    match &result {
        Ok(c) => {
            let mut warnings: Vec<_> = validate(net).warnings().cloned().collect();
            warnings.extend(missing_ratings(net));
            doc["status"] = json!("converged");
            doc["max_considered_mw"] = json!(c.max_mw);
            doc["buses"] = json!(c.buses);
            doc["outages"] = c
                .outages
                .iter()
                .map(|o| {
                    let mut entry = json!({
                        "branches": o.outage.branches.iter().map(|b| b.index() + 1).collect::<Vec<_>>(),
                        "generators": o.outage.generators.iter().map(|g| g.index() + 1).collect::<Vec<_>>(),
                    });
                    if let Some(name) = &o.name {
                        entry["name"] = json!(name);
                    }
                    entry
                })
                .collect();
            doc["outages_without_solution"] = json!(c.unsolved);
            doc["validation"] = issues_json(&warnings);
        }
        Err(e) => {
            let (status, details) = error_parts(e);
            doc["status"] = json!(status);
            doc["error"] = json!({"message": e.to_string(), "details": details});
        }
    }
    let buses = match &study.buses {
        None => "all".to_owned(),
        Some(list) => format!(
            "fnv1a64:{:016x}",
            fnv1a64(json!(list).to_string().as_bytes())
        ),
    };
    doc["reproducibility"] = reproducibility_record(
        net,
        "openflux.capacity-request/v0",
        Method::AcNewtonRaphson.as_str(),
        json!({
            "direction": study.direction.as_str(),
            "q_per_p": study.q_per_p,
            "max_mw": study.max_mw,
            "buses": buses,
            "balance": study.balance.as_str(),
            "outages": study.outages.as_ref().map_or("none".to_owned(), OutageSet::record),
            "lost_generation": LostGeneration::Share.as_str(),
            "overload_percent": study.overload_percent,
            "loading": study.loading.as_str(),
            "outage_rating": study.outage_rating.as_str(),
            "relative_tolerance": RELATIVE_TOLERANCE,
            "worse_voltage_pu": WORSE_VOLTAGE,
            "tolerance_pu": options.tolerance_pu,
            "max_iterations": options.max_iterations,
            "initialization": options.initialization.as_str(),
            "enforce_q_limits": options.enforce_q_limits,
        }),
    );
    (doc, result)
}

/// What limits a bus, in words, such as `"loading of 4-5"`.
pub fn limit_text(net: &Network, row: &BusCapacity) -> String {
    match &row.limit {
        None => String::new(),
        Some(Reason::Loading { branch }) => format!("loading of {}", ends(net, *branch)),
        Some(Reason::Voltage { bus, vm_pu }) => format!("voltage at {bus} ({vm_pu:.3} pu)"),
        Some(Reason::Generation) => "limits of the generators".into(),
        Some(Reason::NoSolution) => "no solution".into(),
    }
}

/// The outage that limits a bus, in words; empty with everything in service.
pub fn outage_text(net: &Network, result: &Capacities, row: &BusCapacity) -> String {
    let Some(position) = row.outage else {
        return String::new();
    };
    let NamedOutage { name, outage } = &result.outages[position - 1];
    if let Some(name) = name {
        return name.clone();
    }
    let branches = outage.branches.iter().map(|b| ends(net, b.index() + 1));
    let generators = outage.generators.iter().map(|g| {
        let bus = net.generators()[g.index()].bus;
        format!("G{} at {}", g.index() + 1, net.bus(bus).external_id)
    });
    branches.chain(generators).collect::<Vec<_>>().join(" + ")
}

/// The capacities as CSV, in the order of the document.
pub fn capacities_csv(net: &Network, result: &Capacities) -> String {
    let mut out = String::from("bus,max_mw,limit,outage\n");
    for row in &result.buses {
        let limit = match &row.limit {
            None => "none".to_owned(),
            Some(_) => limit_text(net, row),
        };
        out += &format!(
            "{},{},{},{}\n",
            row.bus,
            row.max_mw,
            quoted(&limit),
            quoted(&outage_text(net, result, row)),
        );
    }
    out
}

/// Checks a study against the network it is for.
///
/// # Errors
/// A number is out of range, or a bus is not in the network.
pub fn check(study: &Study, net: &Network) -> Result<(), String> {
    check_overload_percent(study.overload_percent)?;
    if !study.q_per_p.is_finite() {
        return Err(format!("q_per_p must be a number, not {}", study.q_per_p));
    }
    if let Some(mw) = study.max_mw.filter(|mw| !(mw.is_finite() && *mw > 0.0)) {
        return Err(format!("max_mw must be a positive number, not {mw}"));
    }
    for &number in study.buses.iter().flatten() {
        if net.bus_by_external_id(number).is_none() {
            return Err(format!("there is no bus {number}"));
        }
    }
    Ok(())
}

fn parse(req: &CapacityRequest) -> Result<(Network, Study, AcOptions), String> {
    let net = from_doc(&req.network).map_err(|e| e.to_string())?;
    let options = ac_options(&req.options)?;
    let study = Study {
        direction: match &req.direction {
            Some(name) => Direction::from_name(name)?,
            None => Direction::default(),
        },
        q_per_p: req.q_per_p.unwrap_or(0.0),
        max_mw: req.max_mw,
        buses: req.buses.clone(),
        balance: match &req.balance {
            Some(name) => Balance::from_name(name)?,
            None => Balance::default(),
        },
        outages: match &req.outages {
            None => None,
            Some(Value::String(name)) if name == "none" => None,
            Some(value) => Some(OutageSet::from_json(value, &net)?),
        },
        overload_percent: req.overload_percent.unwrap_or(OVERLOAD_PERCENT),
        loading: match &req.loading {
            Some(name) => Loading::from_name(name)?,
            None => Loading::default(),
        },
        outage_rating: match &req.outage_rating {
            Some(name) => Rating::from_name(name, &net)?,
            None => Rating::default(),
        },
    };
    check(&study, &net)?;
    Ok((net, study, options))
}

/// Handles a request given as JSON text and returns JSON text. `threads = 0`
/// uses all processors; use 1 where there are no threads (WebAssembly).
pub fn handle_capacity_json(text: &str, threads: usize) -> String {
    let request = serde_json::from_str::<CapacityRequest>(text)
        .map_err(|e| format!("invalid request: {e}"))
        .and_then(|req| parse(&req));
    match request {
        Ok((net, study, options)) => run_capacity(&net, &study, &options, threads).0,
        Err(message) => json!({
            "format": FORMAT,
            "version": VERSION,
            "status": "bad_request",
            "error": {"message": message},
        }),
    }
    .to_string()
}
