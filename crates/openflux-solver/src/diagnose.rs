//! Why an AC power flow has no solution.
//!
//! [`diagnose`] solves the power flow and, if that fails, looks for the reason
//! by calculation. Nothing is reported that was not tried: every finding rests
//! on a power flow that converges once one thing is different, or on a
//! continuation power flow that ends before the load is reached.
//!
//! # Tests, in order
//!
//! 1. **The network is invalid.** The errors of [`openflux_core::validate`]. An
//!    island without a source comes with its load and with the open branches
//!    that would connect it.
//! 2. **Reactive limits.** Without [`AcOptions::enforce_q_limits`] it converges.
//! 3. **The start.** It converges with more iterations, from the other
//!    [`Initialization`], or from the angles of the DC power flow.
//! 4. **Very small impedances.** It converges with 1e-5 pu in their place.
//! 5. **The loading.** Load and generation are halved until there is a solution,
//!    and a continuation power flow ([`crate::cpf`]) follows it from there. If it
//!    passes the given load, a solution exists and the start is to blame. If it
//!    ends before, that is the largest loading *along this path*. If even a
//!    millionth of the load has no solution, the load is not the reason.
//! 6. **The dispatch.** Generation and load differ by more than a tenth of the load,
//!    and it converges once [`crate::balance`] shares the difference.
//!    The network can then carry the load, and only the set points are reported.
//! 7. **Suspicious data.** Values that stand out (at least ten times the next
//!    largest, or outside a usual range) are replaced; if it then converges, they
//!    are reported as [`Certainty::Suspected`]: the calculation shows that they
//!    matter, not that they are wrong. If no single replacement is enough, all of
//!    them together are tried and those that are not needed are dropped.
//!
//! The first of 1 to 5 that finds a solution of the given problem ends the search.

use num_complex::Complex64;
use openflux_core::{
    BranchId, BranchKind, BusId, BusKind, GenId, IssueCode, LoadId, Network, ShuntId, validate,
};

use crate::ac::{AcOptions, AcPowerFlow, solve_ac};
use crate::balance::balance_generation;
use crate::cpf::{CpfDirection, CpfOptions, scaled_network, solve_cpf};
use crate::dc::solve_dc;
use crate::error::PowerFlowError;
use crate::problem::Initialization;
use crate::solution::PowerFlowSolution;

/// How well a finding is established.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Certainty {
    /// The calculation shows it.
    Shown,
    /// The data are unusual, and the power flow converges without them.
    Suspected,
}

impl Certainty {
    /// Stable name used in machine-readable output.
    pub fn as_str(self) -> &'static str {
        match self {
            Certainty::Shown => "shown",
            Certainty::Suspected => "suspected",
        }
    }
}

/// What makes the power flow converge without a change to the data.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Remedy {
    /// Start from the voltages in [`Diagnosis::start`].
    Start,
    /// Share the difference between generation and load ([`balance_generation`]).
    Balance,
    /// Solve without enforcing the reactive limits.
    IgnoreReactiveLimits,
}

impl Remedy {
    /// Stable name used in machine-readable output.
    pub fn as_str(self) -> &'static str {
        match self {
            Remedy::Start => "start",
            Remedy::Balance => "balance",
            Remedy::IgnoreReactiveLimits => "ignore_reactive_limits",
        }
    }
}

/// One reason, or one thing that stands out.
#[derive(Clone, Debug, PartialEq)]
pub struct Finding {
    /// Stable code.
    pub code: &'static str,
    /// Whether it is shown or suspected.
    pub certainty: Certainty,
    /// What was found and by which calculation, in sentences.
    pub message: String,
    /// Buses it is about.
    pub buses: Vec<BusId>,
    /// Branches it is about.
    pub branches: Vec<BranchId>,
    /// What helps, if that is an option of the program.
    pub remedy: Option<Remedy>,
}

impl Finding {
    fn shown(code: &'static str, message: String) -> Self {
        Self {
            code,
            certainty: Certainty::Shown,
            message,
            buses: Vec::new(),
            branches: Vec::new(),
            remedy: None,
        }
    }

    fn at(mut self, buses: Vec<BusId>) -> Self {
        self.buses = buses;
        self
    }

    fn with(mut self, remedy: Remedy) -> Self {
        self.remedy = Some(remedy);
        self
    }
}

/// Result of [`diagnose`].
#[derive(Clone, Debug)]
pub struct Diagnosis {
    /// The power flow as asked for.
    pub result: Result<PowerFlowSolution, PowerFlowError>,
    /// What was found; empty if it converged or if no test found anything.
    pub findings: Vec<Finding>,
    /// Largest load and generation that has a solution, as a multiple of those in
    /// the network, if the continuation power flow found it.
    pub loading_factor: Option<f64>,
    /// A solution of the given network, if there is one that the power flow did not
    /// reach by itself.
    pub start: Option<PowerFlowSolution>,
}

/// Impedance that replaces a smaller one (per unit).
const SMALLEST_IMPEDANCE_PU: f64 = 1e-5;
/// Reactance of an overhead line, which turns an impedance into a length.
const OHM_PER_KM: f64 = 0.4;
/// Length by their reactance of a quarter of the lines above which all of them are suspicious.
const LONG_LINE_KM: f64 = 1000.0;
/// Halvings of the load before it is ruled out as the reason.
const HALVINGS: i32 = 20;
/// Buses or branches named in a message.
const NAMED: usize = 8;

/// Solves the AC power flow of `net` and, if it fails, looks for the reason; see
/// the module documentation.
pub fn diagnose(net: &Network, options: &AcOptions) -> Diagnosis {
    let mut out = Diagnosis {
        result: solve_ac(net, options),
        findings: Vec::new(),
        loading_factor: None,
        start: None,
    };
    match &out.result {
        Ok(_) => {}
        Err(PowerFlowError::InvalidNetwork { .. }) => out.findings = invalid(net),
        Err(_) => search(net, options, &mut out),
    }
    out
}

/// The errors of the validation, with more to say about islands without a source.
fn invalid(net: &Network) -> Vec<Finding> {
    let report = validate(net);
    let mut findings: Vec<Finding> = report
        .errors()
        .filter(|e| e.code != IssueCode::IslandWithoutSlack)
        .map(|e| Finding::shown(e.code.as_str(), format!("{}.", capital(&e.message))))
        .collect();
    let base = net.base_mva();
    for &k in &report.classification.islands_without_slack {
        let members = &report.islands.islands[k];
        let of = |b: BusId| report.islands.island_of[b.index()] == Some(k);
        let load: f64 = net
            .loads()
            .iter()
            .filter(|l| l.in_service && of(l.bus))
            .map(|l| l.p_pu * base)
            .sum();
        let open: Vec<usize> = (0..net.branches().len())
            .filter(|&b| {
                let br = &net.branches()[b];
                !br.in_service && of(br.from) != of(br.to)
            })
            .collect();
        let mut message = format!(
            "{} no connection to a generator that holds a voltage{}.",
            match members.as_slice() {
                [one] => format!("Bus {} has", number(net, *one)),
                _ => format!(
                    "Buses {} have",
                    list(members.iter().map(|&b| number(net, b)))
                ),
            },
            if load != 0.0 {
                format!(", and a load of {} MW", num(load))
            } else {
                String::new()
            }
        );
        if !open.is_empty() {
            message += &format!(
                " Out of service on the way: {}.",
                list(open.iter().map(|&b| branch_name(net, b)))
            );
        }
        let mut finding = Finding::shown("no_supply", message).at(members.clone());
        finding.branches = open.into_iter().map(BranchId::new).collect();
        findings.push(finding);
    }
    findings
}

fn search(net: &Network, given: &AcOptions, out: &mut Diagnosis) {
    if given.enforce_q_limits {
        let free = AcOptions {
            enforce_q_limits: false,
            ..*given
        };
        if let Ok(sol) = solve_ac(net, &free) {
            out.findings.push(reactive_limits(net, &sol));
            return;
        }
    }
    let options = AcOptions {
        enforce_q_limits: false,
        max_iterations: given.max_iterations.max(50),
        ..*given
    };

    if let Some((start, sol)) = other_start(net, given, &options) {
        let finding = match start {
            Some(start) => bad_start(net, start, &sol),
            None => few_iterations(given.max_iterations, &sol),
        };
        out.findings.push(finding);
        out.start = Some(sol);
        return;
    }
    if let Some(finding) = small_impedances(net, &options) {
        out.findings.push(finding);
        return;
    }

    let limit = match loading(net, &options) {
        Loading::Solved(sol) => {
            let start = "from the solution at a lower load";
            out.findings.push(bad_start(net, start, &sol));
            out.start = Some(*sol);
            return;
        }
        Loading::Nose { factor, critical } => {
            out.loading_factor = Some(factor);
            too_much_load(net, factor, critical)
        }
        Loading::UpTo(factor) => Finding::shown(
            "converges_at_lower_load",
            format!(
                "It converges with {} % of the load and generation, and not with all of it.",
                num(100.0 * factor)
            ),
        ),
        Loading::Nowhere => Finding::shown(
            "not_the_load",
            "It does not converge with a millionth of the load and generation either, so the load is not the reason. Look at impedances, taps, phase shifts, shunts and voltage set points.".into(),
        ),
    };
    let data = suspicious_data(net, &options);
    match dispatch(net, &options) {
        // The network can carry the load, so only the set points can be at fault.
        Some(finding) if finding.remedy.is_some() => {
            out.findings.push(finding);
            let powers = |f: &Finding| matches!(f.code, "large_load" | "large_generation");
            out.findings.extend(data.into_iter().filter(powers));
        }
        other => {
            out.findings.push(limit);
            out.findings.extend(other);
            out.findings.extend(data);
        }
    }
}

// Starts ----------------------------------------------------------------------

/// Voltages of 1 pu with the angles of the DC power flow.
fn dc_start(net: &Network) -> Option<Vec<Complex64>> {
    let sol = solve_dc(net).ok()?;
    Some(sol.voltages())
}

/// A solution from another start than the given one, or after more iterations.
fn other_start(
    net: &Network,
    given: &AcOptions,
    options: &AcOptions,
) -> Option<(Option<&'static str>, PowerFlowSolution)> {
    let solver = AcPowerFlow::new(net).ok()?;
    if let Ok(sol) = solver.solve(net, options, None) {
        return Some((None, sol));
    }
    let (other, name) = match given.initialization {
        Initialization::CaseData => (Initialization::Flat, "from a flat start"),
        Initialization::Flat => (Initialization::CaseData, "from the voltages in the network"),
    };
    let flipped = AcOptions {
        initialization: other,
        ..*options
    };
    let from_dc = dc_start(net).and_then(|v| solver.solve(net, options, Some(&v)).ok());
    let found = [
        (name, solver.solve(net, &flipped, None).ok()),
        ("from the angles of the DC power flow", from_dc),
    ];
    // A bad start can also lead to a solution with low voltages that no network has.
    found
        .into_iter()
        .filter_map(|(name, sol)| Some((Some(name), sol?)))
        .max_by(|a, b| lowest(&a.1).1.total_cmp(&lowest(&b.1).1))
}

/// The bus with the lowest voltage, and that voltage.
fn lowest(sol: &PowerFlowSolution) -> (usize, f64) {
    let live = (0..sol.vm_pu.len()).filter(|&i| sol.bus_kinds[i] != BusKind::Isolated);
    live.map(|i| (i, sol.vm_pu[i]))
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .unwrap_or((0, 0.0))
}

fn few_iterations(limit: usize, sol: &PowerFlowSolution) -> Finding {
    Finding::shown(
        "iterations",
        format!(
            "There is a solution, after {} iterations. The limit is {limit}.",
            sol.convergence.iterations
        ),
    )
    .with(Remedy::Start)
}

fn bad_start(net: &Network, start: &str, sol: &PowerFlowSolution) -> Finding {
    let (low, vm) = lowest(sol);
    Finding::shown(
        "start",
        format!(
            "There is a solution. Newton's method reaches it {start}, in {} iterations. Its lowest voltage is {vm:.3} pu, at bus {}.",
            sol.convergence.iterations,
            net.buses()[low].external_id
        ),
    )
    .with(Remedy::Start)
}

/// Whether `net` has a power flow, from the angles of the DC one or a flat start.
fn solvable(net: &Network, options: &AcOptions) -> bool {
    solution(net, options).is_some()
}

fn solution(net: &Network, options: &AcOptions) -> Option<PowerFlowSolution> {
    let solver = AcPowerFlow::new(net).ok()?;
    let options = AcOptions {
        initialization: Initialization::Flat,
        max_iterations: 20,
        ..*options
    };
    dc_start(net)
        .and_then(|v| solver.solve(net, &options, Some(&v)).ok())
        .or_else(|| solver.solve(net, &options, None).ok())
}

// Reactive limits ---------------------------------------------------------------

fn reactive_limits(net: &Network, sol: &PowerFlowSolution) -> Finding {
    let base = net.base_mva();
    let mut buses = Vec::new();
    let mut parts = Vec::new();
    for (k, g) in net.generators().iter().enumerate() {
        let q = sol.gen_q_pu[k];
        let kind = sol.bus_kinds[g.bus.index()];
        if !g.in_service || !matches!(kind, BusKind::Pv | BusKind::Slack) {
            continue;
        }
        let (limit, name) = if q > g.q_max_pu {
            (g.q_max_pu, "maximum")
        } else if q < g.q_min_pu {
            (g.q_min_pu, "minimum")
        } else {
            continue;
        };
        parts.push(format!(
            "{} Mvar at bus {} ({name} {})",
            num(q * base),
            number(net, g.bus),
            num(limit * base)
        ));
        if !buses.contains(&g.bus) {
            buses.push(g.bus);
        }
    }
    Finding::shown(
        "reactive_limits",
        format!(
            "The reactive limits are the reason: without them it converges. The voltage set points then need {}.",
            list(parts.into_iter())
        ),
    )
    .at(buses)
    .with(Remedy::IgnoreReactiveLimits)
}

// Loading -----------------------------------------------------------------------

enum Loading {
    /// The path reaches the given load.
    Solved(Box<PowerFlowSolution>),
    /// It ends at this multiple of the load.
    Nose {
        factor: f64,
        critical: Option<BusId>,
    },
    /// The continuation failed; this multiple has a solution.
    UpTo(f64),
    /// No solution at the smallest load tried.
    Nowhere,
}

/// Follows the solution from a low load up to the given one.
fn loading(net: &Network, options: &AcOptions) -> Loading {
    let direction = CpfDirection::LoadAndGeneration;
    let low = (1..=HALVINGS).find_map(|k| {
        let factor = 0.5_f64.powi(k);
        let mut scaled = scaled_network(net, direction, factor - 1.0);
        let sol = solution(&scaled, options)?;
        for i in 0..sol.vm_pu.len() {
            if sol.bus_kinds[i] != BusKind::Isolated {
                scaled.update_bus(BusId::new(i), |b| {
                    (b.vm_init_pu, b.va_init_rad) = (sol.vm_pu[i], sol.va_rad[i]);
                });
            }
        }
        Some((factor, scaled))
    });
    let Some((low, scaled)) = low else {
        return Loading::Nowhere;
    };
    let curve = solve_cpf(
        &scaled,
        &CpfOptions {
            tolerance_pu: options.tolerance_pu,
            ..CpfOptions::default()
        },
    );
    let Ok(curve) = curve else {
        return Loading::UpTo(low);
    };
    let factor = low * (1.0 + curve.lambda_max);
    // Where the curve passes the given load, between two of its points.
    let target = 1.0 / low - 1.0;
    if let Some(k) = curve.curve.iter().position(|p| p.lambda >= target)
        && k > 0
    {
        let (a, b) = (&curve.curve[k - 1], &curve.curve[k]);
        let t = (target - a.lambda) / (b.lambda - a.lambda);
        let between = |x: &[f64], y: &[f64], i: usize| x[i] + t * (y[i] - x[i]);
        let start: Vec<Complex64> = (0..a.vm_pu.len())
            .map(|i| {
                Complex64::from_polar(
                    between(&a.vm_pu, &b.vm_pu, i),
                    between(&a.va_rad, &b.va_rad, i),
                )
            })
            .collect();
        let solved = AcPowerFlow::new(net).and_then(|s| s.solve(net, options, Some(&start)));
        if let Ok(sol) = solved {
            return Loading::Solved(Box::new(sol));
        }
    }
    if factor >= 1.0 {
        return Loading::UpTo(low);
    }
    Loading::Nose {
        factor,
        critical: curve.critical_bus,
    }
}

fn too_much_load(net: &Network, factor: f64, critical: Option<BusId>) -> Finding {
    let load = load_mw(net);
    let bus = critical.map_or(String::new(), |b| {
        format!(" The voltage gives way first at bus {}.", number(net, b))
    });
    Finding::shown(
        "too_much_load",
        format!(
            "The network cannot carry this load and generation. When both grow together from a low level, the solutions end at {} % of them, a load of {} MW instead of {} MW.{bus}",
            num(100.0 * factor),
            num(factor * load),
            num(load)
        ),
    )
    .at(critical.into_iter().collect())
}

// Dispatch ------------------------------------------------------------------------

fn load_mw(net: &Network) -> f64 {
    let on = net
        .loads()
        .iter()
        .filter(|l| l.in_service && net.bus(l.bus).kind != BusKind::Isolated);
    on.map(|l| l.p_pu).sum::<f64>() * net.base_mva()
}

fn dispatch(net: &Network, options: &AcOptions) -> Option<Finding> {
    let load = load_mw(net);
    let on = || {
        net.generators()
            .iter()
            .filter(|g| g.in_service && net.bus(g.bus).kind != BusKind::Isolated)
    };
    let generation = on().map(|g| g.p_pu).sum::<f64>() * net.base_mva();
    // A feeder has its generator at the slack bus, which is there to supply it.
    let elsewhere = on().any(|g| net.bus(g.bus).kind != BusKind::Slack);
    if !elsewhere || (generation - load).abs() <= 0.1 * load.abs() {
        return None;
    }
    let sums = format!(
        "The generators are set to {} MW for a load of {} MW",
        num(generation),
        num(load)
    );
    // Not from the voltages in the network, which may be bad as well.
    let mut started = net.clone();
    let angles = dc_start(net);
    for i in 0..net.buses().len() {
        let v = angles.as_ref().map(|v| v[i]);
        started.update_bus(BusId::new(i), |b| {
            b.vm_init_pu = 1.0;
            b.va_init_rad = v.map_or(b.va_init_rad, |v| v.arg());
        });
    }
    let options = AcOptions {
        max_iterations: 20,
        initialization: Initialization::CaseData,
        ..*options
    };
    let flat = AcOptions {
        initialization: Initialization::Flat,
        ..options
    };
    let solved = [(&started, options), (net, flat), (net, options)]
        .into_iter()
        .map(|(n, options)| balance_generation(n, &options))
        .find(|r| !matches!(r, Err(e) if !matches!(e, PowerFlowError::GenerationLimits { .. })));
    match solved? {
        Ok(_) => Some(
            Finding::shown(
                "generation_far_from_load",
                format!(
                    "{sums}, and the slack bus has to make up the difference. With the difference shared over all generators it converges."
                ),
            )
            .with(Remedy::Balance),
        ),
        Err(_) => {
            let most = on().map(|g| g.p_max_pu).sum::<f64>() * net.base_mva();
            (load > most).then(|| {
                Finding::shown(
                    "load_above_capacity",
                    format!(
                        "{sums}, and all of them together can produce no more than {} MW.",
                        num(most)
                    ),
                )
            })
        }
    }
}

// Data ------------------------------------------------------------------------------

/// Branches with an impedance so small that they upset the calculation.
fn small_impedances(net: &Network, options: &AcOptions) -> Option<Finding> {
    let small: Vec<usize> = (0..net.branches().len())
        .filter(|&k| {
            let b = &net.branches()[k];
            b.in_service && b.r_pu.hypot(b.x_pu) < SMALLEST_IMPEDANCE_PU
        })
        .collect();
    if small.is_empty() {
        return None;
    }
    let mut changed = net.clone();
    for &k in &small {
        let b = changed.branch_mut(BranchId::new(k));
        (b.r_pu, b.x_pu) = (0.0, SMALLEST_IMPEDANCE_PU);
    }
    if !solvable(&changed, options) {
        return None;
    }
    let named = small.iter().map(|&k| {
        let b = &net.branches()[k];
        format!(
            "{} with {:.1e} pu",
            branch_name(net, k),
            b.r_pu.hypot(b.x_pu)
        )
    });
    let mut finding = Finding::shown(
        "near_zero_impedance",
        format!(
            "An impedance is too small to calculate with: {}. With 1e-5 pu instead it converges, and as a connection that makes no difference.",
            list(named)
        ),
    );
    finding.branches = small.into_iter().map(BranchId::new).collect();
    Some(finding)
}

/// Something that stands out in the data, and what replaces it.
struct Suspect<'a> {
    code: &'static str,
    /// What stands out.
    evidence: String,
    /// What was done to it, as in "With ... it converges".
    without: &'static str,
    /// What it may be.
    guess: &'static str,
    buses: Vec<BusId>,
    branches: Vec<BranchId>,
    replace: Box<dyn Fn(&mut Network) + 'a>,
}

impl Suspect<'_> {
    fn finding(self, alone: bool) -> Finding {
        let with = if alone {
            ""
        } else {
            " and the other changes in this list"
        };
        Finding {
            code: self.code,
            certainty: Certainty::Suspected,
            message: format!(
                "{} It converges with {}{with}. {}",
                self.evidence, self.without, self.guess
            )
            .trim_end()
            .into(),
            buses: self.buses,
            branches: self.branches,
            remedy: None,
        }
    }
}

/// Suspects whose replacement makes the power flow converge.
fn suspicious_data(net: &Network, options: &AcOptions) -> Vec<Finding> {
    let suspects = suspects(net);
    let works = |chosen: &[&Suspect]| {
        let mut changed = net.clone();
        chosen.iter().for_each(|s| (s.replace)(&mut changed));
        solvable(&changed, options)
    };
    let alone: Vec<bool> = suspects.iter().map(|s| works(&[s])).collect();
    if alone.contains(&true) {
        let found = suspects.into_iter().zip(alone).filter(|(_, ok)| *ok);
        // Of the same values, the first replacement that works is enough.
        let mut findings: Vec<Finding> = Vec::new();
        for (s, _) in found {
            if !findings.iter().any(|f| f.code == s.code) {
                findings.push(s.finding(true));
            }
        }
        return findings;
    }
    // One replacement of the same values, not two on top of each other.
    let mut needed: Vec<usize> = (0..suspects.len())
        .filter(|&i| suspects[..i].iter().all(|s| s.code != suspects[i].code))
        .collect();
    let all: Vec<&Suspect> = needed.iter().map(|&i| &suspects[i]).collect();
    if all.len() < 2 || !works(&all) {
        return Vec::new();
    }
    for k in needed.clone() {
        let rest: Vec<usize> = needed.iter().copied().filter(|&i| i != k).collect();
        if works(&rest.iter().map(|&i| &suspects[i]).collect::<Vec<_>>()) {
            needed = rest;
        }
    }
    let together = suspects.into_iter().enumerate();
    together
        .filter(|(i, _)| needed.contains(i))
        .map(|(_, s)| s.finding(false))
        .collect()
}

/// Positions of the values that are at least ten times the next smaller one, and that one.
/// At most half of the values stand out, and it takes `least` to tell.
fn outliers(values: &[(usize, f64)], least: usize) -> Option<(Vec<usize>, f64)> {
    let mut sorted: Vec<(usize, f64)> = values.iter().copied().filter(|v| v.1 > 0.0).collect();
    sorted.sort_by(|a, b| b.1.total_cmp(&a.1));
    if sorted.len() < least {
        return None;
    }
    let ratio = |k: usize| sorted[k - 1].1 / sorted[k].1;
    let cut = (1..=sorted.len() / 2).max_by(|&a, &b| ratio(a).total_cmp(&ratio(b)))?;
    let mut found: Vec<usize> = sorted[..cut].iter().map(|v| v.0).collect();
    found.sort_unstable();
    (ratio(cut) >= 10.0).then(|| (found, sorted[cut].1))
}

fn suspects(net: &Network) -> Vec<Suspect<'_>> {
    let base = net.base_mva();
    let live = |b: BusId| net.bus(b).kind != BusKind::Isolated;
    let mut found: Vec<Suspect> = Vec::new();

    let loads: Vec<(usize, f64)> = net
        .loads()
        .iter()
        .enumerate()
        .filter(|(_, l)| l.in_service && live(l.bus))
        .map(|(k, l)| (k, l.p_pu.hypot(l.q_pu) * base))
        .collect();
    if let Some((out, next)) = outliers(&loads, 3) {
        let named = out.iter().map(|&k| {
            let l = &net.loads()[k];
            format!(
                "{} MVA at bus {}",
                num(l.p_pu.hypot(l.q_pu) * base),
                number(net, l.bus)
            )
        });
        found.push(Suspect {
            code: "large_load",
            evidence: format!(
                "Load that stands out: {}. The next largest is {} MVA.",
                list(named),
                num(next)
            ),
            without: "a thousandth of it",
            guess: "Is it in kW instead of MW?",
            buses: out.iter().map(|&k| net.loads()[k].bus).collect(),
            branches: Vec::new(),
            replace: Box::new(move |n| {
                for &k in &out {
                    let l = n.load_mut(LoadId::new(k));
                    l.p_pu /= 1000.0;
                    l.q_pu /= 1000.0;
                }
            }),
        });
    }

    let generators: Vec<(usize, f64)> = net
        .generators()
        .iter()
        .enumerate()
        .filter(|(_, g)| g.in_service && live(g.bus))
        .map(|(k, g)| (k, g.p_pu.abs() * base))
        .collect();
    if let Some((out, next)) = outliers(&generators, 2) {
        let named = out.iter().map(|&k| {
            let g = &net.generators()[k];
            format!("{} MW at bus {}", num(g.p_pu * base), number(net, g.bus))
        });
        found.push(Suspect {
            code: "large_generation",
            evidence: format!(
                "Generation that stands out: {}. The next largest is {} MW.",
                list(named),
                num(next)
            ),
            without: "a thousandth of it",
            guess: "Is it in kW instead of MW?",
            buses: out.iter().map(|&k| net.generators()[k].bus).collect(),
            branches: Vec::new(),
            replace: Box::new(move |n| {
                for &k in &out {
                    n.generator_mut(GenId::new(k)).p_pu /= 1000.0;
                }
            }),
        });
    }

    branch_suspects(net, &mut found);

    let shunts: Vec<(usize, f64)> = net
        .shunts()
        .iter()
        .enumerate()
        .filter(|(_, s)| s.in_service && live(s.bus))
        .map(|(k, s)| (k, s.g_pu.hypot(s.b_pu) * base))
        .collect();
    let load: f64 = loads.iter().map(|l| l.1).sum();
    let large: Vec<usize> = shunts.iter().filter(|s| s.1 > load).map(|s| s.0).collect();
    if !large.is_empty() {
        let named = large.iter().map(|&k| {
            let s = &net.shunts()[k];
            format!(
                "{} MVA at bus {}",
                num(s.g_pu.hypot(s.b_pu) * base),
                number(net, s.bus)
            )
        });
        found.push(Suspect {
            code: "large_shunt",
            evidence: format!(
                "Shunt that is larger than all loads together ({} MVA): {}.",
                num(load),
                list(named)
            ),
            without: "a thousandth of it",
            guess: "Is it in kvar instead of Mvar, or on another base?",
            buses: large.iter().map(|&k| net.shunts()[k].bus).collect(),
            branches: Vec::new(),
            replace: Box::new(move |n| {
                for &k in &large {
                    let s = n.shunt_mut(ShuntId::new(k));
                    s.g_pu /= 1000.0;
                    s.b_pu /= 1000.0;
                }
            }),
        });
    }

    let far: Vec<usize> = (0..net.generators().len())
        .filter(|&k| {
            let g = &net.generators()[k];
            let holds = matches!(net.bus(g.bus).kind, BusKind::Pv | BusKind::Slack);
            g.in_service && holds && !(0.85..=1.15).contains(&g.vm_setpoint_pu)
        })
        .collect();
    if !far.is_empty() {
        let named = far.iter().map(|&k| {
            let g = &net.generators()[k];
            format!("{} pu at bus {}", num(g.vm_setpoint_pu), number(net, g.bus))
        });
        found.push(Suspect {
            code: "voltage_set_point",
            evidence: format!("Voltage set point far from 1 pu: {}.", list(named)),
            without: "1 pu instead",
            guess: "",
            buses: far.iter().map(|&k| net.generators()[k].bus).collect(),
            branches: Vec::new(),
            replace: Box::new(move |n| {
                for &k in &far {
                    n.generator_mut(GenId::new(k)).vm_setpoint_pu = 1.0;
                }
            }),
        });
    }
    found
}

fn branch_suspects<'a>(net: &'a Network, found: &mut Vec<Suspect<'a>>) {
    let base = net.base_mva();
    let on: Vec<usize> = (0..net.branches().len())
        .filter(|&k| net.branches()[k].in_service)
        .collect();
    let z = |k: usize| {
        let b = &net.branches()[k];
        b.r_pu.hypot(b.x_pu)
    };
    let ids = |out: &[usize]| out.iter().map(|&k| BranchId::new(k)).collect::<Vec<_>>();
    let mut add = |code,
                   evidence,
                   without,
                   guess,
                   out: Vec<usize>,
                   f: fn(&Network, &mut openflux_core::Branch)| {
        found.push(Suspect {
            code,
            evidence,
            without,
            guess,
            buses: Vec::new(),
            branches: ids(&out),
            replace: Box::new(move |n| {
                for &k in &out {
                    let mut b = n.branches()[k].clone();
                    f(n, &mut b);
                    *n.branch_mut(BranchId::new(k)) = b;
                }
            }),
        });
    };

    let sizes: Vec<(usize, f64)> = on.iter().map(|&k| (k, z(k))).collect();
    if let Some((out, next)) = outliers(&sizes, 3) {
        let named = out
            .iter()
            .map(|&k| format!("{} pu on {}", num(z(k)), branch_name(net, k)));
        let evidence = format!(
            "Impedance that stands out: {}. The next largest is {} pu.",
            list(named),
            num(next)
        );
        add(
            "large_impedance",
            evidence,
            "a thousandth of it",
            "Is it in the wrong unit, or on another base?",
            out,
            |_, b| (b.r_pu, b.x_pu) = (b.r_pu / 1000.0, b.x_pu / 1000.0),
        );
    }

    // All impedances: what the reactances say about the length of the lines.
    let mut lengths: Vec<f64> = on
        .iter()
        .map(|&k| &net.branches()[k])
        .filter(|b| b.kind == BranchKind::Line)
        .map(|b| b.x_pu.abs() * ohms_per_pu(net, b) / OHM_PER_KM)
        .collect();
    lengths.sort_by(f64::total_cmp);
    // Not the median: a network can have a high voltage that is wrong and low ones that are short.
    let long = lengths.get(3 * lengths.len() / 4).copied().unwrap_or(0.0);
    if long > LONG_LINE_KM {
        let evidence = || {
            format!(
                "A quarter of the lines have a reactance of at least {} ohm, that of {} km of overhead line.",
                num(long * OHM_PER_KM),
                num(long)
            )
        };
        add(
            "all_impedances",
            evidence(),
            "all impedances read as ohm",
            "Are they in ohm instead of per unit?",
            on.clone(),
            |n, b| {
                let ohms = ohms_per_pu(n, b);
                (b.r_pu, b.x_pu) = (b.r_pu / ohms, b.x_pu / ohms);
            },
        );
        add(
            "all_impedances",
            evidence(),
            "a hundredth of all impedances",
            "Are they in percent, or on another base?",
            on.clone(),
            |_, b| (b.r_pu, b.x_pu) = (b.r_pu / 100.0, b.x_pu / 100.0),
        );
        let lines = |k: &usize| net.branches()[*k].kind == BranchKind::Line;
        add(
            "all_impedances",
            evidence(),
            "a thousandth of the impedance and capacitance of the lines",
            "Is their length in m instead of km?",
            on.iter().copied().filter(lines).collect(),
            |_, b| {
                (b.r_pu, b.x_pu) = (b.r_pu / 1000.0, b.x_pu / 1000.0);
                b.b_pu /= 1000.0;
            },
        );
    }

    let negative: Vec<usize> = on
        .iter()
        .copied()
        .filter(|&k| net.branches()[k].x_pu < 0.0)
        .collect();
    if !negative.is_empty() {
        let named = negative.iter().map(|&k| {
            format!(
                "{} pu on {}",
                num(net.branches()[k].x_pu),
                branch_name(net, k)
            )
        });
        add(
            "negative_reactance",
            format!("Negative reactance: {}.", list(named)),
            "a positive one",
            "It is right for a series capacitor and for the star point of a three-winding transformer.",
            negative,
            |_, b| b.x_pu = b.x_pu.abs(),
        );
    }

    let charging: f64 = on.iter().map(|&k| net.branches()[k].b_pu * base).sum();
    let load: f64 = net
        .loads()
        .iter()
        .filter(|l| l.in_service)
        .map(|l| l.p_pu.hypot(l.q_pu) * base)
        .sum();
    if charging > 3.0 * load {
        add(
            "line_charging",
            format!(
                "The capacitance of the lines produces {} Mvar at 1 pu, for a load of {} MVA.",
                num(charging),
                num(load)
            ),
            "a thousandth of it",
            "Is it in the wrong unit?",
            on.clone(),
            |_, b| b.b_pu /= 1000.0,
        );
    }

    let taps: Vec<usize> = on
        .iter()
        .copied()
        .filter(|&k| !(0.8..=1.25).contains(&net.branches()[k].tap_ratio))
        .collect();
    if !taps.is_empty() {
        let named = taps.iter().map(|&k| {
            format!(
                "{} on {}",
                num(net.branches()[k].tap_ratio),
                branch_name(net, k)
            )
        });
        add(
            "tap_ratio",
            format!("Tap ratio far from 1: {}.", list(named)),
            "a ratio of 1",
            "A ratio is per unit of the base voltages at both ends.",
            taps,
            |_, b| b.tap_ratio = 1.0,
        );
    }

    let shifts: Vec<usize> = on
        .iter()
        .copied()
        .filter(|&k| net.branches()[k].phase_shift_rad.to_degrees().abs() > 1.0)
        .collect();
    if !shifts.is_empty() {
        let named = shifts.iter().map(|&k| {
            format!(
                "{} degrees on {}",
                num(net.branches()[k].phase_shift_rad.to_degrees()),
                branch_name(net, k)
            )
        });
        add(
            "phase_shift",
            format!("Phase shift: {}.", list(named)),
            "no shift",
            "Shifts that do not cancel around a loop drive a power around it.",
            shifts,
            |_, b| b.phase_shift_rad = 0.0,
        );
    }
}

/// Ohm for 1 pu, at the higher voltage of the branch.
fn ohms_per_pu(net: &Network, b: &openflux_core::Branch) -> f64 {
    let kv = net.bus(b.from).base_kv.max(net.bus(b.to).base_kv);
    kv * kv / net.base_mva()
}

// Text --------------------------------------------------------------------------------

fn number(net: &Network, bus: BusId) -> u64 {
    net.bus(bus).external_id
}

fn branch_name(net: &Network, k: usize) -> String {
    let b = &net.branches()[k];
    format!(
        "branch {} ({} -> {})",
        k + 1,
        number(net, b.from),
        number(net, b.to)
    )
}

/// The first few, with commas.
fn list(items: impl Iterator<Item = impl ToString>) -> String {
    let mut all: Vec<String> = items.map(|i| i.to_string()).collect();
    let more = all.len().saturating_sub(NAMED);
    if more > 0 {
        all.truncate(NAMED);
        all.push(format!("and {more} more"));
    }
    all.join(", ")
}

/// Three significant digits, or all of those before the decimal point.
fn num(v: f64) -> String {
    if v == 0.0 || !v.is_finite() {
        return format!("{v}");
    }
    let digits = (2 - v.abs().log10().floor() as i32).clamp(0, 12) as usize;
    let text = format!("{v:.digits$}");
    if text.contains('.') {
        text.trim_end_matches('0').trim_end_matches('.').into()
    } else {
        text
    }
}

fn capital(text: &str) -> String {
    let mut chars = text.chars();
    chars
        .next()
        .map_or(String::new(), |c| c.to_uppercase().chain(chars).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_stand_out_by_the_gap_below_them() {
        let of = |v: &[f64]| outliers(&v.iter().copied().enumerate().collect::<Vec<_>>(), 3);
        assert_eq!(of(&[1.0, 2000.0, 3.0, 4.0]), Some((vec![1], 4.0)));
        assert_eq!(of(&[900.0, 1.0, 2.0, 800.0]), Some((vec![0, 3], 2.0)));
        assert_eq!(of(&[1.0, 2.0, 15.0]), None);
        assert_eq!(of(&[1.0, 2000.0]), None);
        // The small one stands out, not the many large ones.
        assert_eq!(of(&[50.0, 60.0, 70.0, 0.1]), None);
    }

    #[test]
    fn numbers_have_three_digits() {
        let texts: Vec<String> = [259.0, 14945.2, 0.0123456, 1.0, 62.03, -11.4, 0.0]
            .map(num)
            .into();
        assert_eq!(texts, ["259", "14945", "0.0123", "1", "62", "-11.4", "0"]);
    }
}
