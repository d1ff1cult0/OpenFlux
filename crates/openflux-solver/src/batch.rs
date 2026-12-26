//! Many AC power flows on variants of one network, in parallel.
//!
//! * [`solve_scenarios`]: other set points on the same structure (load and
//!   generation time series, Monte Carlo samples). The network is prepared
//!   once; every scenario costs only numeric factorizations.
//! * [`solve_outages`]: branches out of service (N-1, N-2 screening). An
//!   outage that does not split the network keeps the sparsity pattern of the
//!   base network and changes a few admittances; others are prepared anew.
//! * [`Prepared`]: one network again and again, where the next set points depend
//!   on the last result.
//! * [`map_scenarios`]: any study on the network of every scenario.
//! * [`screen_outages`]: outages of branches and generators, for AC or DC, with
//!   the parts that an outage leaves without supply set aside.
//!
//! The base network is solved first and its voltages are the starting point of
//! every variant. A variant that does not converge from there is tried once
//! more from the starting point of [`AcOptions::initialization`]; only then it
//! counts as failed. The start of a variant never depends on other variants, so
//! results are identical for any number of threads.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;

use num_complex::Complex64;
use openflux_core::topology::{classify_buses, islands};
use openflux_core::{
    BranchId, Bus, BusId, BusKind, GenId, Generator, LoadId, Network, Shunt, ShuntId,
};

use crate::ac::{AcOptions, AcPowerFlow, StartFactors};
use crate::balance::share;
use crate::dc::solve_dc;
use crate::error::PowerFlowError;
use crate::interrupt::{INTERVAL, checkpoint, join_in};
use crate::solution::{Method, PowerFlowSolution};

/// Set points of many scenarios, in per unit. Each table is row-major with one
/// row per scenario and one column per load or generator in network order;
/// `None` keeps the values of the network.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Scenarios {
    /// Number of scenarios (rows).
    pub count: usize,
    /// Active power of the loads.
    pub load_p_pu: Option<Vec<f64>>,
    /// Reactive power of the loads.
    pub load_q_pu: Option<Vec<f64>>,
    /// Active power of the generators.
    pub gen_p_pu: Option<Vec<f64>>,
    /// Voltage set points of the generators. At a bus with several, the last one in
    /// service counts, as in a network.
    pub gen_vm_pu: Option<Vec<f64>>,
    /// Branches with other parameters, such as transformers with a tap changer.
    pub branches: Option<BranchChoice>,
}

/// Parameters that a branch can have instead of its own, such as those of a
/// transformer in another tap position. In per unit and radians, as in
/// [`openflux_core::Branch`].
#[derive(Clone, Debug, PartialEq)]
#[allow(missing_docs)]
pub struct BranchParameters {
    pub r_pu: f64,
    pub x_pu: f64,
    pub b_pu: f64,
    pub tap_ratio: f64,
    pub phase_shift_rad: f64,
    /// Shunt admittance that is added at the from bus, such as iron losses.
    pub y_from_pu: Complex64,
    /// Shunt admittance that is added at the to bus.
    pub y_to_pu: Complex64,
    pub in_service: bool,
}

/// Which of several parameters a few branches have in every scenario.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct BranchChoice {
    /// The branches, and what there is to choose from for each. A branch that is out of
    /// service in the network cannot come into service in a scenario.
    pub options: Vec<(BranchId, Vec<BranchParameters>)>,
    /// Row-major with a row per scenario and a column per entry of `options`: the
    /// position in its list.
    pub chosen: Vec<usize>,
}

impl BranchChoice {
    /// `net` with the two shunts that every branch needs, at its from and its to bus.
    fn prepare(&self, net: &mut Network) {
        for (id, _) in &self.options {
            let branch = &net.branches()[id.index()];
            for bus in [branch.from, branch.to] {
                net.add_shunt(Shunt::new(bus, 0.0, 0.0))
                    .expect("the bus of a branch exists");
            }
        }
    }

    /// The positions that a scenario has chosen, one per entry of `options`.
    pub fn row(&self, scenario: usize) -> &[usize] {
        let width = self.options.len();
        &self.chosen[scenario * width..(scenario + 1) * width]
    }

    fn apply(&self, net: &mut Network, scenario: usize) {
        let first = net.shunts().len() - 2 * self.options.len();
        for (k, ((id, options), &choice)) in self.options.iter().zip(self.row(scenario)).enumerate()
        {
            let new = &options[choice];
            let branch = net.branch_mut(*id);
            branch.r_pu = new.r_pu;
            branch.x_pu = new.x_pu;
            branch.b_pu = new.b_pu;
            branch.tap_ratio = new.tap_ratio;
            branch.phase_shift_rad = new.phase_shift_rad;
            branch.in_service = new.in_service;
            for (end, y) in [new.y_from_pu, new.y_to_pu].into_iter().enumerate() {
                let shunt = net.shunt_mut(ShuntId::new(first + 2 * k + end));
                (shunt.g_pu, shunt.b_pu) = (y.re, y.im);
            }
        }
    }
}

/// Number of threads for `count` tasks: `requested`, or all processors if 0.
fn thread_count(requested: usize, count: usize) -> usize {
    let available = || std::thread::available_parallelism().map_or(1, |n| n.get());
    let n = if requested == 0 {
        available()
    } else {
        requested
    };
    n.clamp(1, count.max(1))
}

/// Runs `task(worker state, index)` for every index and hands the results to
/// `sink` on the calling thread, in no particular order.
pub(crate) fn run<W, T: Send>(
    count: usize,
    threads: usize,
    worker: impl Fn() -> W + Sync,
    task: impl Fn(&mut W, usize) -> T + Sync,
    mut sink: impl FnMut(usize, T),
) {
    let threads = thread_count(threads, count);
    if threads == 1 {
        let mut state = worker();
        for i in 0..count {
            checkpoint();
            sink(i, task(&mut state, i));
        }
        return;
    }
    let next = AtomicUsize::new(0);
    // Bounded, so results do not pile up if the sink is the slower side.
    let (send, receive) = mpsc::sync_channel(4 * threads);
    let join_in = join_in();
    std::thread::scope(|scope| {
        for _ in 0..threads {
            let (send, next, worker, task) = (send.clone(), &next, &worker, &task);
            let join_in = &join_in;
            scope.spawn(move || {
                join_in();
                let mut state = worker();
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    if i >= count || send.send((i, task(&mut state, i))).is_err() {
                        break;
                    }
                }
            });
        }
        drop(send);
        // Moved here to be dropped before the threads are joined, if the caller
        // stops: a thread can be waiting to send.
        let receive = receive;
        loop {
            match receive.recv_timeout(INTERVAL) {
                Ok((i, result)) => sink(i, result),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
            checkpoint();
        }
    });
}

/// What the variants take over from the base network, if it has a solution:
/// voltages, and factors whose pivots are tried first.
#[derive(Clone)]
struct Start {
    voltages: Vec<Complex64>,
    factors: StartFactors,
}

impl Start {
    fn new(solver: &AcPowerFlow, net: &Network, options: &AcOptions) -> Option<Self> {
        let mut factors = StartFactors::default();
        let solution = solver.solve_with(net, options, None, &mut factors).ok()?;
        Some(Self {
            voltages: solution.voltages(),
            factors,
        })
    }
}

/// Solves one variant. The factors are always those of the base network, never
/// those of the variant solved before by the same thread.
fn solve_from(
    solver: &AcPowerFlow,
    net: &Network,
    options: &AcOptions,
    start: Option<&Start>,
    same_pattern: bool,
) -> Result<PowerFlowSolution, PowerFlowError> {
    if let Some(start) = start {
        let mut factors = if same_pattern {
            start.factors.clone()
        } else {
            StartFactors::default()
        };
        let first = solver.solve_with(net, options, Some(&start.voltages), &mut factors);
        if first.is_ok() {
            return first;
        }
    }
    solver.solve(net, options, None)
}

/// `task(index)` for every index below `count`, in the order of the indices.
/// `threads = 0` uses all processors.
pub fn parallel_map<T: Send>(
    count: usize,
    threads: usize,
    task: impl Fn(usize) -> T + Sync,
) -> Vec<T> {
    let mut out: Vec<Option<T>> = (0..count).map(|_| None).collect();
    run(
        count,
        threads,
        || (),
        |(), i| task(i),
        |i, result| out[i] = Some(result),
    );
    out.into_iter()
        .map(|t| t.expect("every index has a result"))
        .collect()
}

/// A solved network, prepared to be solved again with other loads and
/// generation. Every solution starts from the one it was made with, so results do
/// not depend on what was solved before.
pub struct Prepared {
    solver: AcPowerFlow,
    start: Start,
}

impl Prepared {
    /// Prepares `net`, starting from a `solution` of it.
    ///
    /// # Errors
    /// The network is invalid.
    pub fn new(
        net: &Network,
        solution: &PowerFlowSolution,
        options: &AcOptions,
    ) -> Result<Self, PowerFlowError> {
        let solver = AcPowerFlow::new(net)?;
        // Only for the factors, whose pivots are tried first later on.
        let mut factors = StartFactors::default();
        let _ = solver.solve_with(net, options, None, &mut factors);
        Ok(Self {
            solver,
            start: Start {
                voltages: solution.voltages(),
                factors,
            },
        })
    }

    /// Solves `net`, which differs from the prepared network in the set points of
    /// loads and generators only.
    ///
    /// # Errors
    /// There is no solution.
    pub fn solve(
        &self,
        net: &Network,
        options: &AcOptions,
    ) -> Result<PowerFlowSolution, PowerFlowError> {
        solve_from(&self.solver, net, options, Some(&self.start), true)
    }
}

impl Scenarios {
    /// Puts the values of one scenario into the network.
    fn apply(&self, net: &mut Network, scenario: usize) {
        fn row(table: &Option<Vec<f64>>, scenario: usize, width: usize) -> &[f64] {
            match table {
                Some(t) => &t[scenario * width..(scenario + 1) * width],
                None => &[],
            }
        }
        let (nl, ng) = (net.loads().len(), net.generators().len());
        for (k, &p) in row(&self.load_p_pu, scenario, nl).iter().enumerate() {
            net.load_mut(LoadId::new(k)).p_pu = p;
        }
        for (k, &q) in row(&self.load_q_pu, scenario, nl).iter().enumerate() {
            net.load_mut(LoadId::new(k)).q_pu = q;
        }
        for (k, &p) in row(&self.gen_p_pu, scenario, ng).iter().enumerate() {
            net.generator_mut(GenId::new(k)).p_pu = p;
        }
        for (k, &vm) in row(&self.gen_vm_pu, scenario, ng).iter().enumerate() {
            net.generator_mut(GenId::new(k)).vm_setpoint_pu = vm;
        }
        if let Some(branches) = &self.branches {
            branches.apply(net, scenario);
        }
    }

    /// The network that [`Self::apply`] changes.
    fn prepare(&self, net: &Network) -> Network {
        let mut net = net.clone();
        if let Some(branches) = &self.branches {
            branches.prepare(&mut net);
        }
        net
    }

    fn check(&self, net: &Network) {
        let (nl, ng) = (net.loads().len(), net.generators().len());
        for (table, width) in [
            (&self.load_p_pu, nl),
            (&self.load_q_pu, nl),
            (&self.gen_p_pu, ng),
            (&self.gen_vm_pu, ng),
        ] {
            if let Some(t) = table {
                assert_eq!(t.len(), self.count * width, "scenario table size");
            }
        }
        if let Some(b) = &self.branches {
            let size = self.count * b.options.len();
            assert_eq!(b.chosen.len(), size, "scenario table size");
            for (id, options) in &b.options {
                assert!(
                    net.branches()[id.index()].in_service || options.iter().all(|o| !o.in_service),
                    "branch {} is out of service in the network",
                    id.index() + 1
                );
            }
        }
    }
}

/// Calls `map(network, threads)` with the network of every scenario and hands the
/// results to `sink(index, result)` on the calling thread, in no particular
/// order. `threads = 0` uses all processors; `map` gets the number of threads
/// that it may use itself, which is more than one if there are few scenarios.
///
/// # Panics
/// If a table does not have `count` rows of the right width.
pub fn map_scenarios<T: Send>(
    net: &Network,
    scenarios: &Scenarios,
    threads: usize,
    map: impl Fn(&Network, usize) -> T + Sync,
    sink: impl FnMut(usize, T),
) {
    scenarios.check(net);
    let threads = thread_count(threads, usize::MAX);
    let inner = (threads / scenarios.count.max(1)).max(1);
    let net = &scenarios.prepare(net);
    run(
        scenarios.count,
        threads,
        || net.clone(),
        |net, s| {
            scenarios.apply(net, s);
            map(net, inner)
        },
        sink,
    );
}

/// Solves every scenario and calls `sink(index, result)` on the calling
/// thread, in no particular order. `threads = 0` uses all processors.
///
/// A scenario in which branches out of service cut off a part of the network without
/// a slack or PV bus is [`PowerFlowError::InvalidNetwork`], as in [`solve_outages`].
///
/// # Errors
/// The network is invalid for every scenario alike.
///
/// # Panics
/// If a table does not have `count` rows of the right width, or puts a branch in service
/// that is out of service in `net`.
pub fn solve_scenarios(
    net: &Network,
    scenarios: &Scenarios,
    options: &AcOptions,
    threads: usize,
    sink: impl FnMut(usize, Result<PowerFlowSolution, PowerFlowError>),
) -> Result<(), PowerFlowError> {
    scenarios.check(net);
    let net = &scenarios.prepare(net);
    let solver = AcPowerFlow::new(net)?;
    let start = Start::new(&solver, net, options);
    let Some(branches) = &scenarios.branches else {
        run(
            scenarios.count,
            threads,
            || net.clone(),
            |net, s| {
                scenarios.apply(net, s);
                solve_from(&solver, net, options, start.as_ref(), true)
            },
            sink,
        );
        return Ok(());
    };
    let changing: Vec<BranchId> = branches
        .options
        .iter()
        .map(|(id, _)| *id)
        .filter(|id| net.branches()[id.index()].in_service)
        .collect();
    run(
        scenarios.count,
        threads,
        || (net.clone(), solver.clone(), None),
        |(net, solver, last), s| {
            scenarios.apply(net, s);
            let row = branches.row(s);
            let whole = match *last {
                Some((before, whole)) if before == row => whole,
                _ => {
                    let whole = solver.in_one_piece(net, &changing);
                    if whole {
                        solver.change_branches(net, &changing);
                    }
                    *last = Some((row, whole));
                    whole
                }
            };
            if whole {
                return solve_from(solver, net, options, start.as_ref(), true);
            }
            AcPowerFlow::new(net)
                .and_then(|parts| solve_from(&parts, net, options, start.as_ref(), false))
        },
        sink,
    );
    Ok(())
}

/// Elements taken out of service together.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Outage {
    /// Lines and transformers.
    pub branches: Vec<BranchId>,
    /// Generators.
    pub generators: Vec<GenId>,
}

impl From<Vec<BranchId>> for Outage {
    fn from(branches: Vec<BranchId>) -> Self {
        Self {
            branches,
            generators: Vec::new(),
        }
    }
}

/// Everything the outages of one network share.
struct Outages<'a> {
    options: &'a AcOptions,
    /// The prepared base network; `None` if it is invalid, and for DC.
    base: Option<AcPowerFlow>,
    start: Option<Start>,
}

impl<'a> Outages<'a> {
    fn new(net: &Network, options: &'a AcOptions) -> Self {
        let base = AcPowerFlow::new(net).ok();
        let start = base.as_ref().and_then(|b| Start::new(b, net, options));
        Self {
            options,
            base,
            start,
        }
    }

    /// The prepared solver of an outage that leaves the network in one piece.
    fn reused(&self, net: &Network, branches: &[BranchId]) -> Option<AcPowerFlow> {
        self.base
            .as_ref()
            .and_then(|base| base.without_branches(net, branches))
    }

    fn solve(
        &self,
        net: &Network,
        reused: Option<&AcPowerFlow>,
    ) -> Result<PowerFlowSolution, PowerFlowError> {
        let start = self.start.as_ref();
        match reused {
            Some(solver) => solve_from(solver, net, self.options, start, true),
            None => AcPowerFlow::new(net)
                .and_then(|solver| solve_from(&solver, net, self.options, start, false)),
        }
    }
}

/// Takes branches out of service and returns what they were before.
fn switch_off(
    net: &mut Network,
    branches: impl Iterator<Item = BranchId>,
) -> Vec<(BranchId, bool)> {
    branches
        .map(|b| {
            (
                b,
                std::mem::replace(&mut net.branch_mut(b).in_service, false),
            )
        })
        .collect()
}

fn switch_back(net: &mut Network, before: &[(BranchId, bool)]) {
    // In reverse, so a branch listed twice gets its first value back.
    for &(b, on) in before.iter().rev() {
        net.branch_mut(b).in_service = on;
    }
}

/// Solves the network once per entry of `outages` (branches taken out of
/// service together) and calls `sink(index, result)` on the calling thread, in
/// no particular order. `threads = 0` uses all processors.
///
/// An outage that cuts off a part of the network without a slack or PV bus is
/// [`PowerFlowError::InvalidNetwork`], as for [`crate::solve_ac`];
/// [`screen_outages`] solves the rest of the network instead.
pub fn solve_outages(
    net: &Network,
    outages: &[Vec<BranchId>],
    options: &AcOptions,
    threads: usize,
    sink: impl FnMut(usize, Result<PowerFlowSolution, PowerFlowError>),
) {
    let shared = Outages::new(net, options);
    run(
        outages.len(),
        threads,
        || net.clone(),
        |net, s| {
            let before = switch_off(net, outages[s].iter().copied());
            let result = shared.solve(net, shared.reused(net, &outages[s]).as_ref());
            switch_back(net, &before);
            result
        },
        sink,
    );
}

/// Takes generators out of service. With the power flow of the network before,
/// `share_from`, the others in the same part of the network take over what they
/// produced there, in proportion to the room each has up to its limit; what does
/// not fit is left to the slack bus. Returns the generators as they were.
fn lose_generators(
    net: &mut Network,
    lost: &[GenId],
    share_from: Option<&PowerFlowSolution>,
) -> Vec<Generator> {
    let before = net.generators().to_vec();
    let lost: Vec<GenId> = lost
        .iter()
        .copied()
        .filter(|g| std::mem::replace(&mut net.generator_mut(*g).in_service, false))
        .collect();
    let Some(base) = share_from else {
        return before;
    };
    let island_of = islands(net).island_of;
    let mut missing = std::collections::BTreeMap::new();
    for g in &lost {
        if let Some(i) = island_of[before[g.index()].bus.index()] {
            *missing.entry(i).or_insert(0.0) += base.gen_p_pu[g.index()];
        }
    }
    for (island, power) in missing {
        let others: Vec<usize> = (0..before.len())
            .filter(|&k| {
                let g = &net.generators()[k];
                g.in_service && island_of[g.bus.index()] == Some(island)
            })
            .collect();
        let room: Vec<f64> = others
            .iter()
            .map(|&k| {
                let (g, now) = (&before[k], base.gen_p_pu[k]);
                if power > 0.0 {
                    (g.p_max_pu - now).max(0.0)
                } else {
                    (now - g.p_min_pu).max(0.0)
                }
            })
            .collect();
        let shares = share(power, &room)
            .or_else(|rest| share(power - rest.copysign(power), &room))
            .unwrap_or_default();
        for (k, extra) in others.into_iter().zip(shares) {
            net.generator_mut(GenId::new(k)).p_pu += extra;
        }
    }
    before
}

/// One outage, as [`screen_outages`] hands it to its callback.
#[derive(Debug)]
pub struct OutageCase<'a> {
    /// Position in the list of outages.
    pub index: usize,
    /// The network that was solved: branches and generators out of service, and
    /// the buses of [`Self::unsupplied`] isolated.
    pub network: &'a Network,
    /// Buses cut off from every slack and PV bus, in network order.
    pub unsupplied: &'a [BusId],
    /// What the loads at these buses draw without the outage (per unit): at 1 pu
    /// voltage for DC, and if the base case has no solution.
    pub lost_load_pu: f64,
    /// Number of separate parts that are still supplied.
    pub islands: usize,
    /// Outcome for the supplied parts.
    pub result: Result<PowerFlowSolution, PowerFlowError>,
    /// The solver of this outage, if it has the structure of the whole network.
    solver: Option<AcPowerFlow>,
    /// Factors of the whole network.
    factors: Option<&'a StartFactors>,
}

impl OutageCase<'_> {
    /// Prepares the network of this outage to be solved again with other loads and
    /// generation, starting from its solution. `None` if it has none.
    pub fn prepare(&mut self, options: &AcOptions) -> Option<Prepared> {
        let solution = self.result.as_ref().ok()?;
        match self.solver.take() {
            Some(solver) => Some(Prepared {
                solver,
                start: Start {
                    voltages: solution.voltages(),
                    factors: self.factors.cloned().unwrap_or_default(),
                },
            }),
            None => Prepared::new(self.network, solution, options).ok(),
        }
    }
}

/// Solves the network once per entry of `outages` and returns what `map` makes
/// of each, in the order of `outages`. `threads = 0` uses all processors;
/// `map` runs on these threads.
///
/// Parts of the network that an outage cuts off from every slack and PV bus are
/// taken out of the calculation with everything connected to them, and
/// reported in [`OutageCase::unsupplied`]. A part that keeps a PV bus is solved
/// with that bus as its slack, also if it lost the generator at the slack bus.
///
/// The slack bus covers the output of a lost generator, unless `share_from` has
/// the power flow of `net`: then the remaining generators share it, each in
/// proportion to the room it has up to its limit.
pub fn screen_outages<T: Send>(
    net: &Network,
    outages: &[Outage],
    share_from: Option<&PowerFlowSolution>,
    method: Method,
    options: &AcOptions,
    threads: usize,
    map: impl Fn(OutageCase<'_>) -> T + Sync,
) -> Vec<T> {
    let shared = match method {
        Method::AcNewtonRaphson => Outages::new(net, options),
        Method::Dc => Outages {
            options,
            base: None,
            start: None,
        },
    };
    let whole = islands(net).islands.len();
    let mut out: Vec<Option<T>> = (0..outages.len()).map(|_| None).collect();
    run(
        outages.len(),
        threads,
        || net.clone(),
        |net, s| {
            let outage = &outages[s];
            let mut before = switch_off(net, outage.branches.iter().copied());
            // Without a generator its bus may no longer hold its voltage.
            let (reused, generators) = if outage.generators.is_empty() {
                (shared.reused(net, &outage.branches), None)
            } else {
                let lost = lose_generators(net, &outage.generators, share_from);
                (None, Some(lost))
            };
            let mut parts = whole;
            let mut unsupplied = Vec::new();
            if reused.is_none() {
                let found = islands(net);
                let dead = classify_buses(net, &found).islands_without_slack;
                parts = found.islands.len() - dead.len();
                unsupplied = dead
                    .iter()
                    .flat_map(|&k| found.islands[k].clone())
                    .collect();
                unsupplied.sort_unstable();
            }
            let mut kinds = Vec::with_capacity(unsupplied.len());
            if !unsupplied.is_empty() {
                for &b in &unsupplied {
                    let kind = |bus: &mut Bus| std::mem::replace(&mut bus.kind, BusKind::Isolated);
                    kinds.push(net.update_bus(b, kind));
                }
                let dead: Vec<BranchId> = net
                    .branches()
                    .iter()
                    .enumerate()
                    .filter(|(_, b)| b.in_service && unsupplied.binary_search(&b.from).is_ok())
                    .map(|(k, _)| BranchId::new(k))
                    .collect();
                before.extend(switch_off(net, dead.into_iter()));
            }
            let result = match method {
                Method::AcNewtonRaphson => shared.solve(net, reused.as_ref()),
                Method::Dc => solve_dc(net),
            };
            // Not `sum()`, which is -0.0 for nothing.
            let lost = net.loads().iter();
            let lost_load_pu = lost
                .filter(|l| l.in_service && unsupplied.binary_search(&l.bus).is_ok())
                .map(|l| {
                    let start = shared.start.as_ref();
                    l.power_at(start.map_or(1.0, |s| s.voltages[l.bus.index()].norm()))
                        .0
                })
                .fold(0.0, |sum, p| sum + p);
            let mapped = map(OutageCase {
                index: s,
                network: net,
                unsupplied: &unsupplied,
                lost_load_pu,
                islands: parts,
                result,
                solver: reused,
                factors: shared.start.as_ref().map(|s| &s.factors),
            });
            for (&b, &kind) in unsupplied.iter().zip(&kinds) {
                net.update_bus(b, |bus| bus.kind = kind);
            }
            switch_back(net, &before);
            for (k, g) in generators.into_iter().flatten().enumerate() {
                *net.generator_mut(GenId::new(k)) = g;
            }
            mapped
        },
        |s, mapped| out[s] = Some(mapped),
    );
    out.into_iter()
        .map(|t| t.expect("every outage is mapped"))
        .collect()
}
