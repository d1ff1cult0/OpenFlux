//! Load profiles: a power flow for every step of a time series. Reads profiles
//! from CSV and handles the `openflux.series-request` and
//! `openflux.series-result` documents, version 0.
//!
//! ```json
//! { "network": { ...openflux.network document... },
//!   "profile": "time,load,generation_mw@12\n2030-01-01 00:00,0.71,35.2\n...",
//!   "generation_follows_load": true,
//!   "first_step": 1, "steps": 8760,
//!   "options": { "tolerance_pu": 1e-8, "max_iterations": 10, "flat_start": false,
//!                "enforce_q_limits": false } }
//! ```
//!
//! # Profiles
//!
//! One line per step after a header line. A column named `time` holds labels.
//! The other columns are
//!
//! | Column | Value |
//! |---|---|
//! | `load`, `generation` | factor on every load or set point in the network |
//! | `load_mw`, `generation_mw` | their total in MW |
//! | the same with `@` and a bus number, as `load@12` | for that bus alone |
//!
//! A column without a bus is for everything that has no column of its own.
//! Totals in MW are divided in proportion to the values in the network. Loads
//! keep their power factor. Columns are separated by commas, semicolons or tabs;
//! with the last two, numbers may have a decimal comma.
//!
//! # Generation
//!
//! Generators without a column follow: they share the change in load, less the
//! change in profiled generation, in proportion to the room each has within its
//! limits, as in [`openflux_solver::balance`]. What does not fit, and the change
//! in losses, comes from the slack bus. With `generation_follows_load` off they
//! keep their set points and the slack bus supplies the whole change.
//!
//! Every step is a separate power flow: nothing carries over from one to the
//! next, no storage, ramp limits or switching actions.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use openflux_core::topology::islands;
use openflux_core::{BusId, BusKind, GenId, LoadId, Network, missing_ratings, validate};
use openflux_solver::balance::share;
use openflux_solver::batch::{Scenarios, solve_scenarios};
use openflux_solver::{AcOptions, Method, PowerFlowError, PowerFlowSolution};

use crate::IoError;
use crate::api::{RequestOptions, ac_options, fnv1a64, options_json, reproducibility_record};
use crate::json::{NetworkDoc, from_doc, to_doc};
use crate::results::{error_parts, error_status, issues_json};
use crate::screening::{Limits, Loading, OVERLOAD_PERCENT, Rating, measure};

/// Format identifier of the result document.
pub const FORMAT: &str = "openflux.series-result";
/// Current format version.
pub const VERSION: u32 = 0;
/// Longest profile, almost three years of quarters of an hour.
pub const MAX_STEPS: usize = 100_000;

/// Steps whose set points are in memory at the same time.
const BLOCK: usize = 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Quantity {
    Load,
    Generation,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Column {
    quantity: Quantity,
    /// Total in MW instead of a factor.
    total_mw: bool,
    /// `None` for everything without a column of its own.
    bus: Option<u64>,
}

/// A time series of loads and generation, as read from CSV.
#[derive(Clone, Debug, PartialEq)]
pub struct Profile {
    /// Label of every step; its number if the profile has no `time` column.
    pub times: Vec<String>,
    columns: Vec<Column>,
    /// One row per step, one value per column.
    values: Vec<f64>,
}

/// Splits a CSV line; a field in double quotes may hold the separator.
fn fields(line: &str, separator: char) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut quoted = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        let last = out.last_mut().expect("never empty");
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                chars.next();
                last.push('"');
            }
            '"' => quoted = !quoted,
            c if c == separator && !quoted => out.push(String::new()),
            c => last.push(c),
        }
    }
    out.into_iter().map(|f| f.trim().to_string()).collect()
}

fn column(name: &str) -> Result<Option<Column>, String> {
    let (what, bus) = match name.split_once('@') {
        Some((what, bus)) => {
            let bus = bus.trim().parse();
            let bus = bus.map_err(|_| format!("column {name:?}: no bus number after the @"))?;
            (what, Some(bus))
        }
        None => (name, None),
    };
    // "Load (MW)" is load_mw.
    let words: Vec<String> = what
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(String::from)
        .collect();
    let (quantity, total_mw) = match words.join("_").as_str() {
        "time" | "timestamp" | "datetime" | "date" if bus.is_none() => return Ok(None),
        "load" => (Quantity::Load, false),
        "load_mw" => (Quantity::Load, true),
        "generation" => (Quantity::Generation, false),
        "generation_mw" => (Quantity::Generation, true),
        _ => {
            return Err(format!(
                "unknown column {name:?}; expected time, load, load_mw, generation or \
                 generation_mw, the last four with @ and a bus number for one bus, as in load@12"
            ));
        }
    };
    Ok(Some(Column {
        quantity,
        total_mw,
        bus,
    }))
}

impl Profile {
    /// Reads a profile; see the module documentation for the columns.
    ///
    /// # Errors
    /// [`IoError::Parse`] with the line of the first problem.
    pub fn parse(text: &str) -> Result<Self, IoError> {
        let text = text.strip_prefix('\u{feff}').unwrap_or(text);
        let mut lines = text
            .lines()
            .enumerate()
            .map(|(i, l)| (i + 1, l))
            .filter(|(_, l)| !l.trim().is_empty());
        let fail = |line: usize, message: String| IoError::Parse { line, message };
        let (number, header) = lines
            .next()
            .ok_or_else(|| fail(1, "the profile is empty".into()))?;
        let separator = [';', '\t'].into_iter().find(|&s| header.contains(s));
        let separator = separator.unwrap_or(',');
        let names = fields(header, separator);
        let mut time = None;
        let mut columns: Vec<(usize, Column)> = Vec::new();
        for (i, name) in names.iter().enumerate() {
            match column(name).map_err(|m| fail(number, m))? {
                None if time.is_some() => return Err(fail(number, "two time columns".into())),
                None => time = Some(i),
                Some(c) => {
                    let same = |o: &(usize, Column)| o.1.quantity == c.quantity && o.1.bus == c.bus;
                    if let Some((j, _)) = columns.iter().find(|o| same(o)) {
                        let message = format!(
                            "columns {:?} and {name:?} are for the same thing",
                            names[*j]
                        );
                        return Err(fail(number, message));
                    }
                    columns.push((i, c));
                }
            }
        }
        if columns.is_empty() {
            return Err(fail(number, "no column with loads or generation".into()));
        }
        let (mut times, mut values) = (Vec::new(), Vec::new());
        for (number, line) in lines {
            if times.len() == MAX_STEPS {
                return Err(fail(number, format!("more than {MAX_STEPS} steps")));
            }
            let row = fields(line, separator);
            if row.len() != names.len() {
                let message = format!("{} fields instead of {}", row.len(), names.len());
                return Err(fail(number, message));
            }
            for &(i, _) in &columns {
                let cell = if separator == ',' {
                    row[i].clone()
                } else {
                    row[i].replace(',', ".")
                };
                let value = cell.parse::<f64>().ok().filter(|v| v.abs() < 1e9);
                values.push(value.ok_or_else(|| {
                    fail(number, format!("{:?}: {:?} is no number", names[i], row[i]))
                })?);
            }
            times.push(match time {
                Some(i) => row[i].clone(),
                None => (times.len() + 1).to_string(),
            });
        }
        if times.is_empty() {
            return Err(fail(number, "no steps after the header line".into()));
        }
        Ok(Self {
            times,
            columns: columns.into_iter().map(|(_, c)| c).collect(),
            values,
        })
    }

    /// Number of steps, at least one.
    pub fn steps(&self) -> usize {
        self.times.len()
    }

    /// Hash of what the study reads from the profile, for the reproducibility record.
    fn hash(&self) -> String {
        let text = format!("{:?}{:?}{:?}", self.times, self.columns, self.values);
        format!("fnv1a64:{:016x}", fnv1a64(text.as_bytes()))
    }
}

/// How one load or generator follows its column: active and reactive power (pu)
/// for each unit of the value in the profile.
#[derive(Clone, Copy, Debug)]
struct Source {
    column: usize,
    p_pu: f64,
    q_pu: f64,
}

/// Set points of one step, per unit, in network order.
struct SetPoints {
    load_p: Vec<f64>,
    load_q: Vec<f64>,
    gen_p: Vec<f64>,
}

/// A profile fitted to a network.
struct Plan<'a> {
    net: &'a Network,
    profile: &'a Profile,
    loads: Vec<Option<Source>>,
    generators: Vec<Option<Source>>,
    /// Generators that share the change in load, per island.
    following: Vec<Vec<usize>>,
    island_of: Vec<Option<usize>>,
}

/// Finds the column of every element; `elements` holds bus, P and Q, or `None`
/// for one that is out of service.
fn sources(
    net: &Network,
    columns: &[Column],
    quantity: Quantity,
    elements: &[Option<(BusId, f64, f64)>],
) -> Result<Vec<Option<Source>>, String> {
    let mut out = vec![None; elements.len()];
    let what = match quantity {
        Quantity::Load => "load",
        Quantity::Generation => "generator",
    };
    let own = |bus: u64| {
        let same = |c: &Column| c.quantity == quantity && c.bus == Some(bus);
        columns.iter().any(same)
    };
    for (i, c) in columns.iter().enumerate() {
        if c.quantity != quantity {
            continue;
        }
        let mine: Vec<(usize, f64, f64)> = elements
            .iter()
            .enumerate()
            .filter_map(|(k, e)| e.map(|(bus, p, q)| (k, net.bus(bus).external_id, p, q)))
            .filter(|&(_, bus, ..)| c.bus.map_or(!own(bus), |b| b == bus))
            .map(|(k, _, p, q)| (k, p, q))
            .collect();
        let place = c.bus.map_or(String::new(), |b| format!(" at bus {b}"));
        if mine.is_empty() {
            return Err(format!(
                "the profile has a column for a {what}{place}, and the network has none in service there"
            ));
        }
        let total: f64 = mine.iter().map(|m| m.1).sum();
        for &(k, p, q) in &mine {
            let (p_pu, q_pu) = if !c.total_mw {
                (p, q)
            } else if total > 0.0 {
                let unit = total * net.base_mva();
                (p / unit, q / unit)
            } else if q == 0.0 {
                (1.0 / (mine.len() as f64 * net.base_mva()), 0.0)
            } else {
                return Err(format!(
                    "a total in MW cannot be divided over the {what}s{place}: they add up to {} MW but have reactive power",
                    total * net.base_mva()
                ));
            };
            out[k] = Some(Source {
                column: i,
                p_pu,
                q_pu,
            });
        }
    }
    Ok(out)
}

impl<'a> Plan<'a> {
    fn new(net: &'a Network, profile: &'a Profile, follow: bool) -> Result<Self, String> {
        let on = |bus: BusId| net.bus(bus).kind != BusKind::Isolated;
        let loads: Vec<_> = net
            .loads()
            .iter()
            .map(|l| (l.in_service && on(l.bus)).then_some((l.bus, l.p_pu, l.q_pu)))
            .collect();
        let generators: Vec<_> = net
            .generators()
            .iter()
            .map(|g| (g.in_service && on(g.bus)).then_some((g.bus, g.p_pu, 0.0)))
            .collect();
        let loads = sources(net, &profile.columns, Quantity::Load, &loads)?;
        let taken = sources(net, &profile.columns, Quantity::Generation, &generators)?;
        let topology = islands(net);
        let mut following = vec![Vec::new(); topology.islands.len()];
        if follow {
            for (k, g) in generators.iter().enumerate() {
                if let (Some((bus, ..)), None) = (g, &taken[k]) {
                    if let Some(i) = topology.island_of[bus.index()] {
                        following[i].push(k);
                    }
                }
            }
        }
        Ok(Self {
            net,
            profile,
            loads,
            generators: taken,
            following,
            island_of: topology.island_of.clone(),
        })
    }

    fn set_points(&self, step: usize) -> SetPoints {
        let width = self.profile.columns.len();
        let row = &self.profile.values[step * width..(step + 1) * width];
        let (loads, generators) = (self.net.loads(), self.net.generators());
        let mut out = SetPoints {
            load_p: loads.iter().map(|l| l.p_pu).collect(),
            load_q: loads.iter().map(|l| l.q_pu).collect(),
            gen_p: generators.iter().map(|g| g.p_pu).collect(),
        };
        // What the generators that follow have to cover, per island.
        let mut change = vec![0.0; self.following.len()];
        for (k, source) in self.loads.iter().enumerate() {
            if let Some(s) = source {
                out.load_p[k] = row[s.column] * s.p_pu;
                out.load_q[k] = row[s.column] * s.q_pu;
                if let Some(i) = self.island_of[loads[k].bus.index()] {
                    change[i] += out.load_p[k] - loads[k].p_pu;
                }
            }
        }
        for (k, source) in self.generators.iter().enumerate() {
            if let Some(s) = source {
                out.gen_p[k] = row[s.column] * s.p_pu;
                if let Some(i) = self.island_of[generators[k].bus.index()] {
                    change[i] -= out.gen_p[k] - generators[k].p_pu;
                }
            }
        }
        for (following, change) in self.following.iter().zip(change) {
            let room = |&k: &usize| {
                let g = &generators[k];
                let room = if change > 0.0 {
                    g.p_max_pu - g.p_pu
                } else {
                    g.p_pu - g.p_min_pu
                };
                room.max(0.0)
            };
            let room: Vec<f64> = following.iter().map(room).collect();
            // Too little room: everything to its limit, the slack bus has the rest.
            let shares = share(change, &room)
                .unwrap_or_else(|_| room.iter().map(|r| r.copysign(change)).collect());
            for (&k, extra) in following.iter().zip(shares) {
                out.gen_p[k] += extra;
            }
        }
        out
    }
}

/// One step of a series.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct StepRow {
    /// Position in the profile, from 1.
    pub step: usize,
    /// Its label.
    pub time: String,
    /// `"converged"`, or the status of the failed power flow.
    pub status: &'static str,
    /// Newton iterations; `None` without a solution, like all fields below.
    pub iterations: Option<usize>,
    /// Active power of the loads (MW), also without a solution.
    pub load_mw: f64,
    /// Output of all generators (MW).
    pub generation_mw: Option<f64>,
    /// Output of the generators at slack buses (MW).
    pub slack_mw: Option<f64>,
    /// Active losses of the branches (MW).
    pub branch_losses_mw: Option<f64>,
    /// Loadings and voltages.
    #[serde(flatten)]
    pub limits: Limits,
}

impl StepRow {
    fn violations(&self) -> usize {
        self.limits.overloads + self.limits.voltage_violations.unwrap_or(0)
    }

    /// Solved, with every loading and voltage within its limits.
    pub fn within_limits(&self) -> bool {
        self.status == "converged" && self.violations() == 0
    }
}

/// The highest loading of a branch over the series.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct BranchRow {
    /// 1-based position in the network.
    pub index: usize,
    /// Number of the from bus.
    pub from: u64,
    /// Number of the to bus.
    pub to: u64,
    /// Highest loading (%); `None` without a rating or out of service.
    pub max_loading_percent: Option<f64>,
    /// The first step with it.
    pub max_loading_step: Option<usize>,
    /// Steps with a loading above its limit.
    pub steps_overloaded: usize,
}

/// The voltages of a bus over the series.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct BusRow {
    /// Number of the bus.
    pub id: u64,
    /// Lowest voltage (pu); `None` if the bus is isolated or no step has a solution.
    pub vm_min_pu: Option<f64>,
    /// The first step with it.
    pub vm_min_step: Option<usize>,
    /// Highest voltage (pu).
    pub vm_max_pu: Option<f64>,
    /// The first step with it.
    pub vm_max_step: Option<usize>,
    /// Steps with a voltage outside the limits of the bus.
    pub steps_outside_limits: usize,
}

/// A finished series.
#[derive(Clone, Debug, PartialEq)]
pub struct Series {
    /// One row per step, in the order of the profile.
    pub steps: Vec<StepRow>,
    /// Every branch, in network order.
    pub branches: Vec<BranchRow>,
    /// Every bus, in network order.
    pub buses: Vec<BusRow>,
}

impl Series {
    /// Positions in [`Self::steps`], most severe first: no solution, then the number
    /// of violations, then the highest loading.
    pub fn by_severity(&self) -> Vec<usize> {
        let loading = |r: &StepRow| r.limits.max_loading_percent.unwrap_or(0.0);
        let mut order: Vec<usize> = (0..self.steps.len()).collect();
        order.sort_by(|&a, &b| {
            let (a, b) = (&self.steps[a], &self.steps[b]);
            (b.status != "converged")
                .cmp(&(a.status != "converged"))
                .then(b.violations().cmp(&a.violations()))
                .then(loading(b).total_cmp(&loading(a)))
        });
        order
    }
}

/// Keeps the extreme value and the first step with it, whatever the order of the steps.
fn extreme(value: &mut Option<f64>, at: &mut Option<usize>, new: f64, step: usize, sign: f64) {
    let better = match (*value, *at) {
        (Some(old), Some(s)) => sign * new > sign * old || (new == old && step < s),
        _ => true,
    };
    if better {
        (*value, *at) = (Some(new), Some(step));
    }
}

impl Series {
    fn empty(net: &Network) -> Self {
        let number = |b| net.bus(b).external_id;
        Self {
            steps: Vec::new(),
            branches: net
                .branches()
                .iter()
                .enumerate()
                .map(|(k, b)| BranchRow {
                    index: k + 1,
                    from: number(b.from),
                    to: number(b.to),
                    max_loading_percent: None,
                    max_loading_step: None,
                    steps_overloaded: 0,
                })
                .collect(),
            buses: net
                .buses()
                .iter()
                .map(|b| BusRow {
                    id: b.external_id,
                    vm_min_pu: None,
                    vm_min_step: None,
                    vm_max_pu: None,
                    vm_max_step: None,
                    steps_outside_limits: 0,
                })
                .collect(),
        }
    }

    fn record(&mut self, net: &Network, row: &mut StepRow, sol: &PowerFlowSolution) {
        let (limits, state) = measure(net, sol, OVERLOAD_PERCENT, (Loading::Power, Rating::A));
        let base = net.base_mva();
        let slack = net
            .generators()
            .iter()
            .zip(&sol.gen_p_pu)
            .filter(|(g, _)| sol.bus_kinds[g.bus.index()] == BusKind::Slack)
            .fold(0.0, |sum, (_, p)| sum + p);
        row.status = "converged";
        row.iterations = Some(sol.convergence.iterations);
        row.generation_mw = Some(sol.gen_p_pu.iter().sum::<f64>() * base);
        row.slack_mw = Some(slack * base);
        row.branch_losses_mw = Some(sol.total_branch_losses_pu().re * base);
        row.limits = limits;
        for (b, (loading, &limit)) in self
            .branches
            .iter_mut()
            .zip(state.loading.iter().zip(&state.limit))
        {
            if let Some(l) = *loading {
                let at = &mut b.max_loading_step;
                extreme(&mut b.max_loading_percent, at, l, row.step, 1.0);
                b.steps_overloaded += usize::from(l > limit);
            }
        }
        for (i, b) in self.buses.iter_mut().enumerate() {
            if sol.bus_kinds[i] != BusKind::Isolated {
                let vm = sol.vm_pu[i];
                extreme(&mut b.vm_min_pu, &mut b.vm_min_step, vm, row.step, -1.0);
                extreme(&mut b.vm_max_pu, &mut b.vm_max_step, vm, row.step, 1.0);
                b.steps_outside_limits += usize::from(state.voltage_violated[i]);
            }
        }
    }
}

/// What to solve besides the network and the profile.
#[derive(Clone, Debug, PartialEq)]
pub struct SeriesOptions {
    /// Generators without a column share the change in load.
    pub generation_follows_load: bool,
    /// First step to solve, from 0, and how many; `None` for all that follow.
    pub range: (usize, Option<usize>),
    /// Options of the power flows.
    pub solver: AcOptions,
    /// Processor threads; 0 uses all. Results do not depend on it.
    pub threads: usize,
}

/// Why a series could not be run.
#[derive(Debug, thiserror::Error)]
pub enum SeriesError {
    /// The profile does not fit the network, or the range the profile.
    #[error("{0}")]
    Profile(String),
    /// The network is invalid.
    #[error(transparent)]
    Network(#[from] PowerFlowError),
}

/// Solves a power flow for every step of a profile. A step without a solution
/// gets a row that says so.
///
/// # Errors
/// The network is invalid, or the profile does not fit it.
pub fn solve_series(
    net: &Network,
    profile: &Profile,
    options: &SeriesOptions,
) -> Result<Series, SeriesError> {
    let plan =
        Plan::new(net, profile, options.generation_follows_load).map_err(SeriesError::Profile)?;
    let (first, count) = options.range;
    let end = count.map_or(profile.steps(), |n| first.saturating_add(n));
    if first >= end || end > profile.steps() {
        let message = format!("the profile has {} step(s)", profile.steps());
        return Err(SeriesError::Profile(message));
    }
    let mut series = Series::empty(net);
    for start in (first..end).step_by(BLOCK) {
        let count = BLOCK.min(end - start);
        let (mut load_p, mut load_q, mut gen_p) = (Vec::new(), Vec::new(), Vec::new());
        let mut rows = Vec::with_capacity(count);
        for step in start..start + count {
            let set = plan.set_points(step);
            let on = net.loads().iter().zip(&set.load_p);
            let load = on
                .filter(|(l, _)| l.in_service && net.bus(l.bus).kind != BusKind::Isolated)
                .fold(0.0, |sum, (_, p)| sum + p);
            rows.push(StepRow {
                step: step + 1,
                time: profile.times[step].clone(),
                status: "error",
                iterations: None,
                load_mw: load * net.base_mva(),
                generation_mw: None,
                slack_mw: None,
                branch_losses_mw: None,
                limits: Limits::default(),
            });
            load_p.extend(set.load_p);
            load_q.extend(set.load_q);
            gen_p.extend(set.gen_p);
        }
        let scenarios = Scenarios {
            count,
            load_p_pu: Some(load_p),
            load_q_pu: Some(load_q),
            gen_p_pu: Some(gen_p),
            gen_vm_pu: None,
            branches: None,
        };
        solve_scenarios(
            net,
            &scenarios,
            &options.solver,
            options.threads,
            |i, result| match &result {
                Ok(sol) => series.record(net, &mut rows[i], sol),
                Err(e) => rows[i].status = error_status(e),
            },
        )?;
        series.steps.extend(rows);
    }
    Ok(series)
}

/// The network with the set points of one step (from 0) of a profile.
///
/// # Errors
/// The profile does not fit the network or has no such step.
pub fn network_at(
    net: &Network,
    profile: &Profile,
    step: usize,
    generation_follows_load: bool,
) -> Result<Network, SeriesError> {
    let plan = Plan::new(net, profile, generation_follows_load).map_err(SeriesError::Profile)?;
    if step >= profile.steps() {
        let message = format!("the profile has {} step(s)", profile.steps());
        return Err(SeriesError::Profile(message));
    }
    let set = plan.set_points(step);
    let mut out = net.clone();
    for (k, (&p, &q)) in set.load_p.iter().zip(&set.load_q).enumerate() {
        let load = out.load_mut(LoadId::new(k));
        (load.p_pu, load.q_pu) = (p, q);
    }
    for (k, &p) in set.gen_p.iter().enumerate() {
        out.generator_mut(GenId::new(k)).p_pu = p;
    }
    Ok(out)
}

fn summary(series: &Series) -> Value {
    let steps = &series.steps;
    let count = |f: fn(&StepRow) -> bool| steps.iter().filter(|r| f(r)).count();
    let solved = || steps.iter().filter(|r| r.status == "converged");
    let load: f64 = solved().map(|r| r.load_mw).sum();
    let losses: f64 = solved().filter_map(|r| r.branch_losses_mw).sum();
    let loads = || steps.iter().map(|r| r.load_mw);
    json!({
        "steps": steps.len(),
        "within_limits": count(StepRow::within_limits),
        "with_overloads": count(|r| r.limits.overloads > 0),
        "with_voltage_violations": count(|r| r.limits.voltage_violations.unwrap_or(0) > 0),
        "without_solution": count(|r| r.status != "converged"),
        "load_min_mw": loads().fold(f64::INFINITY, f64::min),
        "load_max_mw": loads().fold(f64::NEG_INFINITY, f64::max),
        "losses_percent_of_load": (load > 0.0).then_some(100.0 * losses / load),
    })
}

/// Runs a series and returns its document, reproducibility record included,
/// next to the result itself.
pub fn run_series(
    net: &Network,
    profile: &Profile,
    options: &SeriesOptions,
) -> (Value, Result<Series, SeriesError>) {
    let result = solve_series(net, profile, options);
    let method = Method::AcNewtonRaphson.as_str();
    let mut doc = json!({"format": FORMAT, "version": VERSION, "case": net.name, "method": method});
    match &result {
        Ok(s) => {
            let mut warnings: Vec<_> = validate(net).warnings().cloned().collect();
            warnings.extend(missing_ratings(net));
            doc["status"] = json!("completed");
            doc["summary"] = summary(s);
            doc["steps"] = json!(s.steps);
            doc["branches"] = json!(s.branches);
            doc["buses"] = json!(s.buses);
            doc["validation"] = issues_json(&warnings);
        }
        Err(SeriesError::Profile(message)) => return (bad_request(message.clone()), result),
        Err(SeriesError::Network(e)) => {
            let (status, details) = error_parts(e);
            doc["status"] = json!(status);
            doc["error"] = json!({"message": e.to_string(), "details": details});
        }
    }
    let mut record = options_json(&options.solver);
    record["profile_hash"] = json!(profile.hash());
    record["generation_follows_load"] = json!(options.generation_follows_load);
    record["first_step"] = json!(options.range.0 + 1);
    record["steps"] = json!(options.range.1.unwrap_or(profile.steps() - options.range.0));
    doc["reproducibility"] =
        reproducibility_record(net, "openflux.series-request/v0", method, record);
    (doc, result)
}

/// One table of a result document as CSV: `"steps"`, `"branches"` or `"buses"`,
/// with an empty cell for `null`.
pub fn series_csv(doc: &Value, table: &str) -> String {
    let columns: &[&str] = match table {
        "steps" => &[
            "step",
            "time",
            "status",
            "iterations",
            "load_mw",
            "generation_mw",
            "slack_mw",
            "branch_losses_mw",
            "max_loading_percent",
            "max_loading_branch",
            "overloads",
            "vm_min_pu",
            "vm_min_bus",
            "vm_max_pu",
            "vm_max_bus",
            "voltage_violations",
        ],
        "branches" => &[
            "index",
            "from",
            "to",
            "max_loading_percent",
            "max_loading_step",
            "steps_overloaded",
        ],
        _ => &[
            "id",
            "vm_min_pu",
            "vm_min_step",
            "vm_max_pu",
            "vm_max_step",
            "steps_outside_limits",
        ],
    };
    let cell = |v: &Value| match v {
        Value::Null => String::new(),
        Value::String(s) if s.contains([',', '"', '\n']) => {
            format!("\"{}\"", s.replace('"', "\"\""))
        }
        Value::String(s) => s.clone(),
        v => v.to_string(),
    };
    let mut out = columns.join(",") + "\n";
    for row in doc[table].as_array().into_iter().flatten() {
        let cells: Vec<String> = columns.iter().map(|c| cell(&row[*c])).collect();
        out += &(cells.join(",") + "\n");
    }
    out
}

/// A request to run a series, or for the network at one of its steps.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct SeriesRequest {
    /// The network.
    pub network: NetworkDoc,
    /// The profile as CSV text.
    pub profile: String,
    /// Default `true`.
    #[serde(default)]
    pub generation_follows_load: Option<bool>,
    /// First step to solve, from 1. Default 1.
    #[serde(default)]
    pub first_step: Option<usize>,
    /// Number of steps. Default: all that follow.
    #[serde(default)]
    pub steps: Option<usize>,
    /// Solver options, as for a power flow.
    #[serde(default)]
    pub options: RequestOptions,
}

fn bad_request(message: String) -> Value {
    json!({"format": FORMAT, "version": VERSION, "status": "bad_request", "error": {"message": message}})
}

fn parse(text: &str, threads: usize) -> Result<(Network, Profile, SeriesOptions), String> {
    let request: SeriesRequest =
        serde_json::from_str(text).map_err(|e| format!("invalid request: {e}"))?;
    let net = from_doc(&request.network).map_err(|e| e.to_string())?;
    let profile = Profile::parse(&request.profile).map_err(|e| format!("profile: {e}"))?;
    let first = request.first_step.unwrap_or(1);
    let options = SeriesOptions {
        generation_follows_load: request.generation_follows_load.unwrap_or(true),
        range: (
            first.checked_sub(1).ok_or("steps count from 1")?,
            request.steps,
        ),
        solver: ac_options(&request.options)?,
        threads,
    };
    Ok((net, profile, options))
}

/// Handles a request given as JSON text and returns JSON text. `threads = 0`
/// uses all processors; use 1 where there are no threads (WebAssembly).
pub fn handle_series_json(text: &str, threads: usize) -> String {
    match parse(text, threads) {
        Ok((net, profile, options)) => run_series(&net, &profile, &options).0,
        Err(message) => bad_request(message),
    }
    .to_string()
}

/// The network at `first_step` of a request: `{"ok":true,"network":{...}}`, or
/// `{"ok":false,"error":"..."}`.
pub fn handle_series_step_json(text: &str) -> String {
    let network = parse(text, 1).and_then(|(net, profile, o)| {
        network_at(&net, &profile, o.range.0, o.generation_follows_load).map_err(|e| e.to_string())
    });
    match network {
        Ok(net) => json!({"ok": true, "network": to_doc(&net)}),
        Err(message) => json!({"ok": false, "error": message}),
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use openflux_solver::solve_ac;

    /// Slack at 1; at 2 a generator of 40 MW (0 to 60) and at 3 one of 20 MW (10
    /// to 100); loads of 50 MW at 3 and 30 + 20 MW at 4.
    const NET: &str = r#"{"format":"openflux.network","version":0,"base_mva":100,
      "buses":[{"id":1,"kind":"slack","base_kv":110},
               {"id":2,"kind":"pv","base_kv":110},
               {"id":3,"kind":"pv","base_kv":110},
               {"id":4,"kind":"pq","base_kv":110,"vm_min_pu":0.97}],
      "branches":[{"from":1,"to":2,"r_pu":0.01,"x_pu":0.1,"rate_a_mva":60},
                  {"from":2,"to":3,"r_pu":0.01,"x_pu":0.1},
                  {"from":3,"to":4,"r_pu":0.01,"x_pu":0.1,"rate_a_mva":80},
                  {"from":1,"to":4,"r_pu":0.01,"x_pu":0.1,"rate_a_mva":80}],
      "generators":[{"bus":2,"p_mw":40,"p_min_mw":0,"p_max_mw":60},
                    {"bus":3,"p_mw":20,"p_min_mw":10,"p_max_mw":100},
                    {"bus":1,"p_mw":0,"p_min_mw":0,"p_max_mw":0}],
      "loads":[{"bus":3,"p_mw":50,"q_mvar":10},{"bus":4,"p_mw":30,"q_mvar":12},{"bus":4,"p_mw":20}]}"#;

    fn net() -> Network {
        crate::json::from_json_str(NET).unwrap()
    }

    /// Set points in MW of the first step: active and reactive loads, generators.
    fn first(profile: &str, follow: bool) -> [Vec<f64>; 3] {
        let n = network_at(&net(), &Profile::parse(profile).unwrap(), 0, follow).unwrap();
        let mw = |v: Vec<f64>| v.iter().map(|x| (x * 1e8).round() / 1e6).collect();
        [
            mw(n.loads().iter().map(|l| l.p_pu).collect()),
            mw(n.loads().iter().map(|l| l.q_pu).collect()),
            mw(n.generators().iter().map(|g| g.p_pu).collect()),
        ]
    }

    #[test]
    fn columns_set_loads_with_their_power_factor() {
        let same = [vec![50.0, 30.0, 20.0], vec![10.0, 12.0, 0.0]];
        assert_eq!(first("load\n1", true)[..2], same);
        assert_eq!(first("generation\n1", true)[..2], same);
        let half = [vec![25.0, 15.0, 10.0], vec![5.0, 6.0, 0.0]];
        assert_eq!(first("load\n0.5", true)[..2], half);
        assert_eq!(first("load_mw\n50", true)[..2], half);
        // A bus with a column of its own is not part of the others.
        let mixed = [vec![25.0, 60.0, 40.0], vec![5.0, 24.0, 0.0]];
        assert_eq!(first("load@4,load\n2,0.5", true)[..2], mixed);
        assert_eq!(first("load_mw,load_mw@4\n25,100", true)[..2], mixed);
    }

    #[test]
    fn other_generators_share_the_change_within_their_limits() {
        // 10 MW more load; room for 20 and 80 MW.
        assert_eq!(first("load\n1.1", true)[2], [42.0, 28.0, 0.0]);
        assert_eq!(first("load\n1.1", false)[2], [40.0, 20.0, 0.0]);
        // 25 MW less load; room for 40 and 10 MW downwards.
        assert_eq!(first("load\n0.75", true)[2], [20.0, 15.0, 0.0]);
        // More than fits: both at their limit, and the slack bus has the rest.
        assert_eq!(first("load\n4", true)[2], [60.0, 100.0, 0.0]);
        assert_eq!(first("load\n0", true)[2], [0.0, 10.0, 0.0]);
        // 10 MW more load and 30 MW less from bus 2.
        let profiled = first("load,generation_mw@2\n1.1,10", true);
        assert_eq!(profiled[2], [10.0, 60.0, 0.0]);
        assert_eq!(first("generation@3\n2", false)[2], [40.0, 40.0, 0.0]);
    }

    #[test]
    fn a_total_goes_to_generators_without_set_points_in_equal_parts() {
        assert_eq!(first("generation_mw@1\n5", false)[2], [40.0, 20.0, 5.0]);
    }

    #[test]
    fn profiles_come_in_the_dialects_of_spreadsheets() {
        let expected = Profile::parse("time,load,generation_mw@12\na,0.5,10\nb,1,-2.5\n").unwrap();
        for text in [
            "\u{feff}time;load;generation_mw@12\r\na;0,5;10\r\nb;1;-2,5\r\n",
            "Time\tLoad\tGeneration (MW) @ 12\n\na\t0.5\t10\nb\t1\t-2,5",
            "\"time\",\"load\",\"generation MW@12\"\n\"a\",\"0.5\",10\nb,1,-2.5",
        ] {
            assert_eq!(Profile::parse(text).unwrap(), expected, "{text}");
        }
        assert_eq!(Profile::parse("load\n1\n2").unwrap().times, ["1", "2"]);
        assert_eq!(fields(r#""a, ""b""",c"#, ','), ["a, \"b\"", "c"]);
    }

    #[test]
    fn mistakes_in_a_profile_are_named_with_their_line() {
        for (text, line, part) in [
            ("", 1, "empty"),
            ("\nwind,load\n1,1", 2, "unknown column \"wind\""),
            ("load@x\n1", 1, "no bus number"),
            ("load,load_mw\n1,1", 1, "same thing"),
            ("time\n1", 1, "no column with"),
            ("time,date,load\n1,1,1", 1, "two time columns"),
            ("load\n", 1, "no steps"),
            ("time,load\na,1\nb", 3, "1 fields instead of 2"),
            ("load\n1\n\n-\n", 4, "is no number"),
            ("load\nNaN", 2, "is no number"),
            ("load\n1e300", 2, "is no number"),
        ] {
            match Profile::parse(text) {
                Err(IoError::Parse { line: l, message }) => {
                    assert_eq!(l, line, "{text:?}: {message}");
                    assert!(message.contains(part), "{text:?}: {message}");
                }
                other => panic!("{text:?}: {other:?}"),
            }
        }
        for text in ["load@2\n1", "generation@4\n1", "load@99\n1"] {
            let profile = Profile::parse(text).unwrap();
            assert!(network_at(&net(), &profile, 0, true).is_err(), "{text}");
        }
    }

    fn request(profile: &str, extra: &str) -> String {
        let profile = json!(profile);
        format!(r#"{{"network":{NET},"profile":{profile}{extra}}}"#)
    }

    fn run(profile: &str, extra: &str, threads: usize) -> Value {
        serde_json::from_str(&handle_series_json(&request(profile, extra), threads)).unwrap()
    }

    /// 40 steps; the load at bus 4 of step 31 is beyond any solution.
    fn profile() -> String {
        let mut text = String::from("time,load,load_mw@4\n");
        for i in 0..40 {
            let peak = if i == 30 { 5000.0 } else { f64::from(i) * 4.0 };
            text += &format!("h{i},{},{peak}\n", 1.0 + f64::from(i % 7) / 10.0);
        }
        text
    }

    #[test]
    fn every_row_is_the_power_flow_of_that_step() {
        let doc = run(&profile(), "", 1);
        assert_eq!(doc["status"], "completed", "{doc}");
        let parsed = Profile::parse(&profile()).unwrap();
        let near = |a: &Value, b: f64| (a.as_f64().unwrap() - b).abs() < 1e-5;
        let (mut top, mut low) = ((0.0, 0), (f64::INFINITY, 0));
        for (i, row) in doc["steps"].as_array().unwrap().iter().enumerate() {
            assert_eq!(row["step"], i + 1);
            assert_eq!(row["time"], format!("h{i}"));
            let network = network_at(&net(), &parsed, i, true).unwrap();
            let Ok(sol) = solve_ac(&network, &AcOptions::default()) else {
                assert_eq!(i, 30);
                assert_ne!(row["status"], "converged");
                assert!(row["vm_min_pu"].is_null() && row["load_mw"].is_number());
                continue;
            };
            let (limits, state) = measure(
                &network,
                &sol,
                OVERLOAD_PERCENT,
                (Loading::Power, Rating::A),
            );
            assert!(near(
                &row["max_loading_percent"],
                limits.max_loading_percent.unwrap()
            ));
            assert_eq!(row["overloads"], limits.overloads);
            assert!(near(&row["vm_min_pu"], limits.vm_min_pu.unwrap()));
            assert_eq!(
                row["voltage_violations"],
                limits.voltage_violations.unwrap()
            );
            assert!(near(&row["slack_mw"], sol.gen_p_pu[2] * 100.0));
            let balance = |k: &str| row[k].as_f64().unwrap();
            let loss = balance("generation_mw") - balance("load_mw");
            assert!(near(&row["branch_losses_mw"], loss));
            let loading = state.loading[3].unwrap();
            if loading > top.0 {
                top = (loading, i + 1);
            }
            if sol.vm_pu[3] < low.0 {
                low = (sol.vm_pu[3], i + 1);
            }
        }
        assert!(near(&doc["branches"][3]["max_loading_percent"], top.0));
        assert_eq!(doc["branches"][3]["max_loading_step"], top.1);
        assert!(doc["branches"][1]["max_loading_percent"].is_null());
        assert!(near(&doc["buses"][3]["vm_min_pu"], low.0));
        assert_eq!(doc["buses"][3]["vm_min_step"], low.1);
        assert_eq!(doc["summary"]["without_solution"], 1);
        let sum = |a: &str, b: &str| -> u64 {
            let rows = doc[a].as_array().unwrap();
            rows.iter().filter_map(|r| r[b].as_u64()).sum()
        };
        assert!(sum("steps", "overloads") > 0 && sum("steps", "voltage_violations") > 0);
        assert_eq!(
            sum("steps", "overloads"),
            sum("branches", "steps_overloaded")
        );
        assert_eq!(
            sum("steps", "voltage_violations"),
            sum("buses", "steps_outside_limits")
        );
        for (table, rows) in [("steps", 41), ("branches", 5), ("buses", 5)] {
            let csv = series_csv(&doc, table);
            assert_eq!(csv.lines().count(), rows);
            let width = csv.lines().next().unwrap().split(',').count();
            assert_eq!(doc[table][0].as_object().unwrap().len(), width, "{table}");
        }
    }

    #[test]
    fn threads_and_ranges_change_nothing() {
        let whole = run(&profile(), "", 1);
        assert_eq!(run(&profile(), "", 4), whole);
        let part = run(&profile(), r#","first_step":29,"steps":5"#, 1);
        let steps = whole["steps"].as_array().unwrap();
        assert_eq!(part["steps"].as_array().unwrap()[..], steps[28..33]);
    }

    #[test]
    fn severity_puts_failures_first() {
        let profile = Profile::parse(&profile()).unwrap();
        let options = SeriesOptions {
            generation_follows_load: true,
            range: (0, None),
            solver: AcOptions::default(),
            threads: 1,
        };
        let series = solve_series(&net(), &profile, &options).unwrap();
        let order = series.by_severity();
        assert_eq!(order[0], 30);
        let at = |i: usize| series.steps[order[i]].violations();
        assert!((1..39).all(|i| at(i) >= at(i + 1)));
    }

    #[test]
    fn bad_requests_are_reported() {
        for (profile, extra) in [
            ("load\nx", ""),
            ("load@99\n1", ""),
            ("load\n1", r#","first_step":0"#),
            ("load\n1", r#","first_step":2"#),
            ("load\n1", r#","steps":2"#),
            ("load\n1", r#","steps":0"#),
            ("load\n1", r#","nope":1"#),
        ] {
            let doc = run(profile, extra, 1);
            assert_eq!(doc["status"], "bad_request", "{profile:?} {extra}");
        }
        let step = |p: &str, x: &str| -> Value {
            serde_json::from_str(&handle_series_step_json(&request(p, x))).unwrap()
        };
        assert_eq!(step("load\n1", r#","first_step":2"#)["ok"], false);
        let doc = step("load\n1\n2", r#","first_step":2"#);
        assert_eq!(doc["network"]["loads"][0]["p_mw"], 100.0);
    }
}
