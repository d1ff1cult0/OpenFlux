//! Many AC power flows on variants of one network, in parallel.
//!
//! * [`solve_scenarios`]: other set points on the same structure (load and
//!   generation time series, Monte Carlo samples). The network is prepared
//!   once; every scenario costs only numeric factorizations.
//! * [`solve_outages`]: branches out of service (N-1, N-2 screening). An
//!   outage that does not split the network keeps the sparsity pattern of the
//!   base network and changes a few admittances; others are prepared anew.
//!
//! The base network is solved first and its voltages are the starting point of
//! every variant. A variant that does not converge from there is tried once
//! more from the starting point of [`AcOptions::initialization`]; only then it
//! counts as failed. The start of a variant never depends on other variants, so
//! results are identical for any number of threads.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;

use num_complex::Complex64;
use openflux_core::{BranchId, GenId, LoadId, Network};

use crate::ac::{AcOptions, AcPowerFlow};
use crate::error::PowerFlowError;
use crate::lu::LuFactors;
use crate::solution::PowerFlowSolution;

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
fn run<W, T: Send>(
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
            sink(i, task(&mut state, i));
        }
        return;
    }
    let next = AtomicUsize::new(0);
    // Bounded, so results do not pile up if the sink is the slower side.
    let (send, receive) = mpsc::sync_channel(4 * threads);
    std::thread::scope(|scope| {
        for _ in 0..threads {
            let (send, next, worker, task) = (send.clone(), &next, &worker, &task);
            scope.spawn(move || {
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
        for (i, result) in receive {
            sink(i, result);
        }
    });
}

/// What the variants take over from the base network, if it has a solution:
/// voltages, and factors whose pivots are tried first.
#[derive(Clone)]
struct Start {
    voltages: Vec<Complex64>,
    factors: Option<LuFactors>,
}

impl Start {
    fn new(solver: &AcPowerFlow, net: &Network, options: &AcOptions) -> Option<Self> {
        let mut factors = None;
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
        let mut factors = start.factors.clone().filter(|_| same_pattern);
        let first = solver.solve_with(net, options, Some(&start.voltages), &mut factors);
        if first.is_ok() {
            return first;
        }
    }
    solver.solve(net, options, None)
}

/// Solves every scenario and calls `sink(index, result)` on the calling
/// thread, in no particular order. `threads = 0` uses all processors.
///
/// # Errors
/// The network is invalid for every scenario alike.
///
/// # Panics
/// If a table does not have `count` rows of the right width.
pub fn solve_scenarios(
    net: &Network,
    scenarios: &Scenarios,
    options: &AcOptions,
    threads: usize,
    sink: impl FnMut(usize, Result<PowerFlowSolution, PowerFlowError>),
) -> Result<(), PowerFlowError> {
    let (nl, ng) = (net.loads().len(), net.generators().len());
    for (table, width) in [
        (&scenarios.load_p_pu, nl),
        (&scenarios.load_q_pu, nl),
        (&scenarios.gen_p_pu, ng),
    ] {
        if let Some(t) = table {
            assert_eq!(t.len(), scenarios.count * width, "scenario table size");
        }
    }
    let solver = AcPowerFlow::new(net)?;
    let start = Start::new(&solver, net, options);
    run(
        scenarios.count,
        threads,
        || net.clone(),
        |net, s| {
            if let Some(t) = &scenarios.load_p_pu {
                for (k, &p) in t[s * nl..(s + 1) * nl].iter().enumerate() {
                    net.load_mut(LoadId::new(k)).p_pu = p;
                }
            }
            if let Some(t) = &scenarios.load_q_pu {
                for (k, &q) in t[s * nl..(s + 1) * nl].iter().enumerate() {
                    net.load_mut(LoadId::new(k)).q_pu = q;
                }
            }
            if let Some(t) = &scenarios.gen_p_pu {
                for (k, &p) in t[s * ng..(s + 1) * ng].iter().enumerate() {
                    net.generator_mut(GenId::new(k)).p_pu = p;
                }
            }
            solve_from(&solver, net, options, start.as_ref(), true)
        },
        sink,
    );
    Ok(())
}

/// Solves the network once per entry of `outages` (branches taken out of
/// service together) and calls `sink(index, result)` on the calling thread, in
/// no particular order. `threads = 0` uses all processors.
///
/// An outage that cuts off a part of the network without a slack or PV bus is
/// [`PowerFlowError::InvalidNetwork`], as for [`crate::solve_ac`].
pub fn solve_outages(
    net: &Network,
    outages: &[Vec<BranchId>],
    options: &AcOptions,
    threads: usize,
    sink: impl FnMut(usize, Result<PowerFlowSolution, PowerFlowError>),
) {
    let base = AcPowerFlow::new(net).ok();
    let start = base.as_ref().and_then(|b| Start::new(b, net, options));
    run(
        outages.len(),
        threads,
        || net.clone(),
        |net, s| {
            let before: Vec<bool> = outages[s]
                .iter()
                .map(|&b| std::mem::replace(&mut net.branch_mut(b).in_service, false))
                .collect();
            let reused = base
                .as_ref()
                .and_then(|base| base.without_branches(net, &outages[s]));
            let result = match reused {
                Some(solver) => solve_from(&solver, net, options, start.as_ref(), true),
                None => AcPowerFlow::new(net)
                    .and_then(|solver| solve_from(&solver, net, options, start.as_ref(), false)),
            };
            // In reverse, so a branch listed twice gets its first value back.
            for (&b, &on) in outages[s].iter().zip(&before).rev() {
                net.branch_mut(b).in_service = on;
            }
            result
        },
        sink,
    );
}
