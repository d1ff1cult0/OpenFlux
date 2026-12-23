//! Power-flow solutions and their post-processing.
//!
//! Post-processing follows MATPOWER's `pfsoln`:
//!
//! * At slack buses the total generator active power is the computed bus
//!   injection plus the local load; the first in-service generator takes the
//!   difference to the others' scheduled output.
//! * At PV and slack buses the total generator reactive power is the computed
//!   reactive injection plus the local reactive load. Several generators at
//!   one bus share it in proportion to their reactive ranges when all limits
//!   are finite and the total range is positive, otherwise equally.
//!
//! The per-generator split is a convention; bus totals are what the network
//! equations determine, and they are what the validation harness compares.

use num_complex::Complex64;
use openflux_core::{BusKind, Network};

/// Which formulation produced a solution.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Method {
    /// Linearized DC power flow.
    Dc,
    /// Full AC power flow, Newton–Raphson in polar coordinates.
    AcNewtonRaphson,
}

impl Method {
    /// Stable name used in machine-readable output.
    pub fn as_str(self) -> &'static str {
        match self {
            Method::Dc => "dc",
            Method::AcNewtonRaphson => "ac-newton-raphson",
        }
    }
}

/// Power flowing into a branch at both terminals (per unit). Losses are
/// `p_from + p_to` and `q_from + q_to`.
#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct BranchFlow {
    /// Active power into the branch at the from end.
    pub p_from_pu: f64,
    /// Reactive power into the branch at the from end.
    pub q_from_pu: f64,
    /// Active power into the branch at the to end.
    pub p_to_pu: f64,
    /// Reactive power into the branch at the to end.
    pub q_to_pu: f64,
}

/// Convergence record of a solve.
#[derive(Clone, Debug, PartialEq)]
pub struct Convergence {
    /// Newton iterations performed (0 if the initial point already met the
    /// tolerance; 1 for the direct DC solve).
    pub iterations: usize,
    /// Final infinity norm of the power mismatch (per unit). For DC this is the
    /// residual of the linear system.
    pub max_mismatch_pu: f64,
    /// Tolerance the solution satisfies (per unit).
    pub tolerance_pu: f64,
    /// Mismatch norm before each iteration and after the last.
    pub mismatch_history: Vec<f64>,
}

/// A non-fatal observation about a solution (e.g. a generator outside its
/// reactive limits, which this release reports but does not enforce).
#[derive(Clone, Debug, PartialEq)]
pub struct Notice {
    /// Stable code.
    pub code: &'static str,
    /// Explanation naming the element.
    pub message: String,
}

/// A converged power-flow solution. All vectors are indexed like the
/// corresponding network element lists. Isolated buses report `|V| = 0`.
#[derive(Clone, Debug, PartialEq)]
pub struct PowerFlowSolution {
    /// Formulation.
    pub method: Method,
    /// Voltage magnitude per bus (per unit). Exactly 1 for DC.
    pub vm_pu: Vec<f64>,
    /// Voltage angle per bus (radians, not wrapped).
    pub va_rad: Vec<f64>,
    /// Effective bus kinds used by the solver.
    pub bus_kinds: Vec<BusKind>,
    /// Net active injection per bus, `Σ P_gen − Σ P_load` (per unit). Shunt
    /// consumption is part of the network side, `Re(V ∘ conj(Y V))`.
    pub p_injection_pu: Vec<f64>,
    /// Net reactive injection per bus, per unit. Zero for DC.
    pub q_injection_pu: Vec<f64>,
    /// Active output per generator (0 if out of service), per unit.
    pub gen_p_pu: Vec<f64>,
    /// Reactive output per generator (0 if out of service), per unit.
    pub gen_q_pu: Vec<f64>,
    /// Flow per branch (0 if out of service).
    pub branch_flows: Vec<BranchFlow>,
    /// Convergence record.
    pub convergence: Convergence,
    /// Non-fatal notices.
    pub notices: Vec<Notice>,
}

impl PowerFlowSolution {
    /// Complex bus voltages (per unit).
    pub fn voltages(&self) -> Vec<Complex64> {
        self.vm_pu
            .iter()
            .zip(&self.va_rad)
            .map(|(&m, &a)| Complex64::from_polar(m, a))
            .collect()
    }

    /// Power of all loads in service at the voltages of the solution (per unit).
    /// Loads at buses without supply count too, at 1 pu.
    pub fn total_load_pu(&self, net: &Network) -> Complex64 {
        let on = net.loads().iter().filter(|l| l.in_service);
        on.fold(Complex64::new(0.0, 0.0), |sum, l| {
            let i = l.bus.index();
            let live = self.bus_kinds[i] != BusKind::Isolated && self.method != Method::Dc;
            let (p, q) = l.power_at(if live { self.vm_pu[i] } else { 1.0 });
            sum + Complex64::new(p, q)
        })
    }

    /// Total series and shunt branch losses `Σ (S_from + S_to)` (per unit).
    pub fn total_branch_losses_pu(&self) -> Complex64 {
        self.branch_flows
            .iter()
            .map(|f| Complex64::new(f.p_from_pu + f.p_to_pu, f.q_from_pu + f.q_to_pu))
            .sum()
    }
}

/// Reporting threshold for reactive-limit notices (per unit). Violations below
/// it are round-off and not worth reporting; 1e-6 pu is 0.1 kvar at 100 MVA.
const Q_LIMIT_NOTICE_TOL_PU: f64 = 1e-6;

/// Assigns generator outputs from computed bus injections (see module docs).
/// `p_calc` is the net injection per bus, and `ac` has the reactive one and the
/// voltage magnitudes (`None` for DC).
pub(crate) fn dispatch_generators(
    net: &Network,
    kinds: &[BusKind],
    p_calc: &[f64],
    ac: Option<(&[f64], &[f64])>,
) -> (Vec<f64>, Vec<f64>, Vec<Notice>) {
    let n = kinds.len();
    let mut gen_p: Vec<f64> = net
        .generators()
        .iter()
        .map(|g| if g.in_service { g.p_pu } else { 0.0 })
        .collect();
    let mut gen_q: Vec<f64> = net
        .generators()
        .iter()
        .map(|g| if g.in_service { g.q_pu } else { 0.0 })
        .collect();
    let mut load_p = vec![0.0; n];
    let mut load_q = vec![0.0; n];
    for l in net.loads() {
        if l.in_service {
            let i = l.bus.index();
            let (p, q) = l.power_at(ac.map_or(1.0, |(_, vm)| vm[i]));
            load_p[i] += p;
            load_q[i] += q;
        }
    }
    let mut gens_at: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (k, g) in net.generators().iter().enumerate() {
        if g.in_service && kinds[g.bus.index()] != BusKind::Isolated {
            gens_at[g.bus.index()].push(k);
        }
    }
    for i in 0..n {
        let gens = &gens_at[i];
        if gens.is_empty() {
            continue;
        }
        if kinds[i] == BusKind::Slack {
            let total = p_calc[i] + load_p[i];
            let others: f64 = gens[1..].iter().map(|&k| gen_p[k]).sum();
            gen_p[gens[0]] = total - others;
        }
        if matches!(kinds[i], BusKind::Slack | BusKind::Pv) {
            let total = match ac {
                Some((q, _)) => q[i] + load_q[i],
                None => 0.0,
            };
            share_reactive(net, gens, total, &mut gen_q);
        }
    }
    let mut notices = Vec::new();
    if ac.is_some() {
        for (k, g) in net.generators().iter().enumerate() {
            if !g.in_service || !matches!(kinds[g.bus.index()], BusKind::Slack | BusKind::Pv) {
                continue;
            }
            let q = gen_q[k];
            if q > g.q_max_pu + Q_LIMIT_NOTICE_TOL_PU || q < g.q_min_pu - Q_LIMIT_NOTICE_TOL_PU {
                notices.push(Notice {
                    code: "reactive_limit_violation",
                    message: format!(
                        "generator {} at bus {}: Q = {:.6} pu outside [{}, {}] pu (limits are not enforced)",
                        k + 1,
                        net.bus(g.bus).external_id,
                        q,
                        g.q_min_pu,
                        g.q_max_pu
                    ),
                });
            }
        }
    }
    (gen_p, gen_q, notices)
}

/// Divides the reactive output `total` of a bus over its generators `gens`, as
/// MATPOWER's `pfsoln` does: in proportion to the ranges of their limits. An
/// infinite limit counts as `|total|` plus all finite limits at the bus, so a
/// generator with limits stays within them as long as another has none.
/// Without any range, all are equally far from their limit.
pub(crate) fn share_reactive(net: &Network, gens: &[usize], total: f64, gen_q: &mut [f64]) {
    if let [k] = *gens {
        gen_q[k] = total;
        return;
    }
    let limits = |k: usize| {
        let g = &net.generators()[k];
        (g.q_min_pu, g.q_max_pu)
    };
    let finite = |x: f64| if x.is_finite() { x.abs() } else { 0.0 };
    let proxy = gens.iter().fold(total.abs(), |sum, &k| {
        let (low, high) = limits(k);
        sum + finite(low) + finite(high)
    });
    let range = |k: usize| {
        let (low, high) = limits(k);
        (low.max(-proxy), high.min(proxy))
    };
    let (low, high) = gens.iter().fold((0.0, 0.0), |(a, b), &k| {
        let (low, high) = range(k);
        (a + low, b + high)
    });
    for &k in gens {
        let (qmin, qmax) = range(k);
        gen_q[k] = if high - low > 10.0 * f64::EPSILON {
            qmin + (total - low) / (high - low) * (qmax - qmin)
        } else {
            qmin + (total - low) / gens.len() as f64
        };
    }
}
