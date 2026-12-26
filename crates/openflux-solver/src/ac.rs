//! AC power flow by the Newton–Raphson method in polar coordinates.
//!
//! # Formulation
//!
//! With bus voltages `V_i = |V_i| e^{jθ_i}`, bus admittance matrix `Y` and
//! specified injections `S_spec` (generation − load), the power-flow equations
//! are the complex mismatch
//!
//! ```text
//! ΔS(θ, |V|) = V ∘ conj(Y V) − S_spec = 0.
//! ```
//!
//! Unknowns are `θ` at PV and PQ buses and `|V|` at PQ buses. The equations
//! kept are `Re ΔS` at PV and PQ buses and `Im ΔS` at PQ buses, giving the real
//! residual `F(x)` of dimension `n_pv + 2 n_pq`. Newton's method iterates
//!
//! ```text
//! J(x_k) Δx = −F(x_k),     x_{k+1} = x_k + Δx,
//! ```
//!
//! with the Jacobian built from the complex partial derivatives
//! (MATPOWER `dSbus_dV`, polar form; see also Tinney & Hart, 1967)
//!
//! ```text
//! ∂S_i/∂θ_k   = −j V_i conj(Y_ik V_k)            + δ_ik · j V_i conj(I_i)
//! ∂S_i/∂|V_k| =    V_i conj(Y_ik V_k) / |V_k|    + δ_ik · conj(I_i) V_i / |V_i|
//! ```
//!
//! where `I = Y V`. `J` has the sparsity of `Y` in each of its four blocks.
//!
//! # Voltage-dependent loads
//!
//! A load can be constant power, constant current and constant impedance in any
//! proportion ([`openflux_core::VoltageShares`]). `S_spec,i` is then
//! `S_i⁰ + a_i |V_i| + b_i |V_i|²`, and `∂F_i/∂|V_i|` has the extra term
//! `−(a_i + 2 b_i |V_i|)`, which is on the diagonal of a block of `J`.
//!
//! # Convergence criterion
//!
//! The iteration stops when `‖F‖_∞ < tolerance` (per unit on the system base;
//! default `1e-8`, MATPOWER's default, i.e. 1 W at 100 MVA). This is checked on
//! the initial point and after every update. If the limit of iterations is
//! reached first, [`PowerFlowError::NotConverged`] is returned with the
//! mismatch history; if the iterate becomes non-finite or a voltage magnitude
//! non-positive, [`PowerFlowError::Diverged`] is returned. No solution is
//! returned in either case.
//!
//! # Assumptions and limitations
//!
//! * No remote voltage control. With constant-power loads this is identical to
//!   MATPOWER `runpf` defaults.
//! * Generator reactive limits are checked and reported as notices. They are
//!   enforced only with [`AcOptions::enforce_q_limits`] (see below).
//! * Convergence is local and quadratic near the solution. Far from it (heavy
//!   loading, poor initial point) Newton's method may fail; no step control or
//!   continuation is applied in this release.
//!
//! # Reactive-limit enforcement
//!
//! With [`AcOptions::enforce_q_limits`] the solver follows MATPOWER `runpf`
//! with `ENFORCE_Q_LIMS = 1` (all violations at once):
//!
//! 1. Solve; compute each in-service generator's reactive output as MATPOWER
//!    `pfsoln` does (bus total shared in proportion to the reactive ranges).
//! 2. Find generators above `Q_max + ε` or below `Q_min − ε`, with
//!    `ε = 5·10⁻⁶ MVAr` (MATPOWER `opf.violation`). If there are none, stop.
//! 3. If the violating generators are exactly the remaining generators at PV
//!    and slack buses, the limits cannot be met: return
//!    [`PowerFlowError::ReactiveLimitsInfeasible`].
//! 4. Otherwise hold each violating generator at the violated limit, freeze
//!    the active output of every generator at its bus at the value just
//!    computed, and switch the bus to PQ. If a slack bus is switched, its
//!    island promotes its first remaining PV bus to slack, as on import.
//! 5. Re-solve from the previous solution and repeat from step 1.
//!
//! Every pass fixes at least one generator, so the loop ends after at most as
//! many passes as there are generators. When the slack moved, all angles of
//! its island are shifted so the original slack keeps its specified angle.
//! The voltage at a switched bus then deviates from its set point, and the
//! new slack absorbs the change in losses. Each held generator and each moved
//! slack is reported as a notice. If a held generator ends on the wrong side of its set
//! point, where releasing it would correct the voltage, the notice `held_on_wrong_side`
//! names its bus.
//!
//! This never lets go of a generator, so it can miss solutions that exist. If it
//! fails, a second way is tried in which generators control their voltage again
//! once their limit no longer binds, and in which the slack does not move
//! (`spec/power-flow.md`, section 6a). Its solutions carry the notice
//! `reactive_limits_released`. If only the slack bus is left outside its limits,
//! it is held at its limit as well: it keeps its angle and the balance of active
//! power, and its voltage magnitude becomes an unknown (`slack_at_reactive_limit`).
//!
//! # Incremental use
//!
//! [`AcPowerFlow::new`] performs everything that depends only on the network
//! structure: validation, bus partition, `Y` assembly, the Jacobian sparsity
//! pattern and the symbolic LU analysis. [`AcPowerFlow::solve`] reuses them, so
//! a re-solve after a set-point change costs only numeric factorizations, and
//! can be warm-started from a previous solution.
//!
//! The passes of reactive-limit enforcement differ in the bus kinds only. They share a
//! Jacobian with a row and a column for the angle and the magnitude of *every* bus, in which
//! the equation of a known one is `Δx = 0`. So one pattern, one ordering and nearly always the
//! same pivots serve all passes, and also all outages of [`crate::batch`].

use std::sync::{Arc, OnceLock};

use num_complex::Complex64;
use openflux_core::topology::{Islands, classify_buses, islands};
use openflux_core::{BranchId, BusId, BusKind, GenId, Generator, Network};

use crate::error::PowerFlowError;
use crate::lu::{LuFactors, SparseLu};
use crate::problem::{
    BusPartition, Initialization, Injections, checked_partition, initial_voltages,
    voltage_setpoints,
};
use crate::solution::{
    BranchFlow, Convergence, Method, Notice, PowerFlowSolution, dispatch_generators, share_reactive,
};
use crate::sparse::CscPattern;
use crate::ybus::Ybus;

/// Options of the Newton–Raphson solver.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct AcOptions {
    /// Convergence tolerance on `‖F‖_∞` in per unit. Default `1e-8`.
    pub tolerance_pu: f64,
    /// Maximum number of Newton iterations. Default 10 (MATPOWER default).
    pub max_iterations: usize,
    /// Starting point when no warm start is given.
    pub initialization: Initialization,
    /// Enforce generator reactive limits by switching buses from PV to PQ
    /// (MATPOWER `ENFORCE_Q_LIMS = 1`, see the module documentation). Default
    /// `false`: limits are only checked and reported.
    pub enforce_q_limits: bool,
}

impl Default for AcOptions {
    fn default() -> Self {
        Self {
            tolerance_pu: 1e-8,
            max_iterations: 10,
            initialization: Initialization::CaseData,
            enforce_q_limits: false,
        }
    }
}

/// Threshold above which a reactive output counts as a limit violation when
/// limits are enforced: 5e-6 MVAr, MATPOWER's `opf.violation` default.
const Q_LIMIT_ENFORCE_TOL_MVAR: f64 = 5e-6;

/// Which reactive limit a generator is held at.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
enum QLimit {
    Lower,
    Upper,
}

impl QLimit {
    fn name(self) -> &'static str {
        match self {
            QLimit::Lower => "lower",
            QLimit::Upper => "upper",
        }
    }
}

/// Unused slot marker in [`JacobianMap`].
const NONE: u32 = u32::MAX;

/// Maps every entry `p` of `Y` to the up to four Jacobian entries it produces:
/// `[∂P_i/∂θ_k, ∂P_i/∂|V_k|, ∂Q_i/∂θ_k, ∂Q_i/∂|V_k|]`, as positions in the CSC
/// value array (or [`NONE`]).
#[derive(Clone, Debug)]
struct JacobianMap {
    slots: Vec<[u32; 4]>,
    nnz: usize,
}

/// The Jacobian with the angle `i` and the magnitude `n + i` of all `n` buses as unknowns.
#[derive(Debug)]
struct EveryBus {
    jac: JacobianMap,
    lu: SparseLu,
}

/// Factorizations to start from: their pivots are tried before a fresh factorization.
#[derive(Clone, Debug, Default)]
pub(crate) struct StartFactors {
    /// Of the Jacobian for the bus kinds of the network.
    given_kinds: Option<LuFactors>,
    /// Of the Jacobian that the passes of reactive-limit enforcement share.
    every_bus: Option<LuFactors>,
}

/// A Newton–Raphson power flow prepared for one network structure.
#[derive(Clone, Debug)]
pub struct AcPowerFlow {
    fingerprint: u64,
    pub(crate) partition: BusPartition,
    pub(crate) ybus: Ybus,
    /// Row of the `Y` entry at each storage position (CSR stores only columns).
    ybus_rows: Vec<u32>,
    /// Unknown index of `θ_i` (= index of equation `P_i`), per bus.
    pub(crate) theta_idx: Vec<Option<usize>>,
    /// Unknown index of `|V_i|` (= index of equation `Q_i`), per bus.
    pub(crate) vm_idx: Vec<Option<usize>>,
    pub(crate) dim: usize,
    jac: JacobianMap,
    /// `(row, column)` of every Jacobian entry, by CSC storage position.
    pub(crate) jac_coords: Vec<(usize, usize)>,
    lu: SparseLu,
    /// Positions of the ones in the rows of what is known, if those are part of the Jacobian.
    known: Vec<u32>,
    /// Prepared when it is first needed. It follows from the pattern of `Y`, which copies of
    /// this solver share.
    every_bus: Arc<OnceLock<EveryBus>>,
}

/// Coordinates, positions and symbolic analysis of a Jacobian with these unknowns.
#[allow(clippy::type_complexity)]
fn prepare_jacobian(
    ybus: &Ybus,
    ybus_rows: &[u32],
    theta_idx: &[Option<usize>],
    vm_idx: &[Option<usize>],
    dim: usize,
) -> Result<(Vec<(usize, usize)>, JacobianMap, SparseLu), PowerFlowError> {
    let m = &ybus.matrix;
    let mut coords = Vec::with_capacity(4 * m.nnz());
    let mut owners = Vec::with_capacity(4 * m.nnz());
    for p in 0..m.nnz() {
        let (i, k) = (ybus_rows[p] as usize, m.col(p));
        let rows = [theta_idx[i], theta_idx[i], vm_idx[i], vm_idx[i]];
        let cols = [theta_idx[k], vm_idx[k], theta_idx[k], vm_idx[k]];
        for block in 0..4 {
            if let (Some(r), Some(c)) = (rows[block], cols[block]) {
                coords.push((r, c));
                owners.push((p, block));
            }
        }
    }
    let (pattern, pos) = CscPattern::from_coordinates(dim, &coords);
    let mut jac_coords = vec![(0, 0); pattern.nnz()];
    for (e, &p) in pos.iter().enumerate() {
        jac_coords[p] = coords[e];
    }
    let mut slots = vec![[NONE; 4]; m.nnz()];
    for (e, &(p, block)) in owners.iter().enumerate() {
        slots[p][block] = pos[e] as u32;
    }
    let lu = SparseLu::analyze(&pattern).map_err(|source| PowerFlowError::Linear {
        context: "Jacobian symbolic analysis".into(),
        source,
    })?;
    let nnz = pattern.nnz();
    Ok((jac_coords, JacobianMap { slots, nnz }, lu))
}

impl AcPowerFlow {
    /// Validates the network and performs all structure-dependent work.
    pub fn new(net: &Network) -> Result<Self, PowerFlowError> {
        let (partition, _report) = checked_partition(net)?;
        let ybus = Ybus::build(net);
        let n = partition.kinds.len();

        let mut theta_idx = vec![None; n];
        let mut vm_idx = vec![None; n];
        for (k, &i) in partition.pvpq.iter().enumerate() {
            theta_idx[i] = Some(k);
        }
        for (k, &i) in partition.pq.iter().enumerate() {
            vm_idx[i] = Some(partition.pvpq.len() + k);
        }
        let dim = partition.pvpq.len() + partition.pq.len();
        let mut ybus_rows = vec![0u32; ybus.matrix.nnz()];
        for i in 0..n {
            ybus_rows[ybus.matrix.row_range(i)].fill(i as u32);
        }
        let (jac_coords, jac, lu) = prepare_jacobian(&ybus, &ybus_rows, &theta_idx, &vm_idx, dim)?;

        Ok(Self {
            fingerprint: net.structural_fingerprint(),
            partition,
            ybus,
            ybus_rows,
            theta_idx,
            vm_idx,
            dim,
            jac,
            jac_coords,
            lu,
            known: Vec::new(),
            every_bus: Arc::default(),
        })
    }

    /// A solver for the same `Y` whose bus kinds can be changed with [`Self::set_kinds`],
    /// which has to be called before the first solution.
    fn for_any_kinds(&self) -> Result<Self, PowerFlowError> {
        let n = self.partition.kinds.len();
        let all = match self.every_bus.get() {
            Some(all) => all,
            None => {
                let theta_idx: Vec<_> = (0..n).map(Some).collect();
                let vm_idx: Vec<_> = (n..2 * n).map(Some).collect();
                let (_, jac, lu) =
                    prepare_jacobian(&self.ybus, &self.ybus_rows, &theta_idx, &vm_idx, 2 * n)?;
                self.every_bus.get_or_init(|| EveryBus { jac, lu })
            }
        };
        Ok(Self {
            fingerprint: self.fingerprint,
            partition: self.partition.clone(),
            ybus: self.ybus.clone(),
            ybus_rows: self.ybus_rows.clone(),
            theta_idx: vec![None; n],
            vm_idx: vec![None; n],
            dim: 2 * n,
            jac: all.jac.clone(),
            jac_coords: Vec::new(),
            lu: all.lu.clone(),
            known: Vec::new(),
            every_bus: Arc::clone(&self.every_bus),
        })
    }

    /// Takes over the bus kinds of `net`, whose islands are `islands`, in a solver made by
    /// [`Self::for_any_kinds`]. The voltage magnitude of the slack buses `free` is unknown and
    /// their reactive power given; their angle stays known and their active power unknown.
    fn set_kinds(
        &mut self,
        net: &Network,
        islands: &Islands,
        free: &[usize],
    ) -> Result<(), PowerFlowError> {
        let classified = classify_buses(net, islands);
        // What the kinds and limits can do to a network that was valid. The full check
        // decides, and has the message.
        let odd = |g: &Generator| !g.q_pu.is_finite() || !(g.vm_setpoint_pu > 0.0);
        if !classified.islands_without_slack.is_empty() || net.generators().iter().any(odd) {
            checked_partition(net)?;
        }
        self.partition = BusPartition::from_kinds(classified.kinds);
        self.partition.pq.extend_from_slice(free);
        self.partition.pq.sort_unstable();

        let n = self.partition.kinds.len();
        self.theta_idx.fill(None);
        self.vm_idx.fill(None);
        for &i in &self.partition.pvpq {
            self.theta_idx[i] = Some(i);
        }
        for &i in &self.partition.pq {
            self.vm_idx[i] = Some(n + i);
        }
        let all = self.every_bus.get().expect("made by for_any_kinds");
        for (p, slot) in self.jac.slots.iter_mut().enumerate() {
            let (i, k) = (self.ybus_rows[p] as usize, self.ybus.matrix.col(p));
            let row = [self.theta_idx[i].is_some(), self.vm_idx[i].is_some()];
            let col = [self.theta_idx[k].is_some(), self.vm_idx[k].is_some()];
            for block in 0..4 {
                let used = row[block / 2] && col[block % 2];
                slot[block] = if used { all.jac.slots[p][block] } else { NONE };
            }
        }
        self.known.clear();
        for i in 0..n {
            let own = all.jac.slots[self.ybus.diag_pos[i]];
            if self.theta_idx[i].is_none() {
                self.known.push(own[0]);
            }
            if self.vm_idx[i].is_none() {
                self.known.push(own[3]);
            }
        }
        Ok(())
    }

    /// The bus admittance matrix this solver was prepared with.
    pub fn ybus(&self) -> &Ybus {
        &self.ybus
    }

    /// Number of unknowns (`n_pv + 2 n_pq`).
    pub fn dimension(&self) -> usize {
        self.dim
    }

    /// Number of structural nonzeros of the Jacobian.
    pub fn jacobian_nnz(&self) -> usize {
        self.jac.nnz
    }

    /// Buses whose angle and whose voltage magnitude are unknown, in the order
    /// of the rows and columns of the Jacobian: angles (active power) first.
    pub fn unknowns(&self) -> (&[usize], &[usize]) {
        (&self.partition.pvpq, &self.partition.pq)
    }

    /// The Jacobian of the power flow equations at the bus voltages `v`, as
    /// `(row, column)` pairs, sorted by column, with their values in per unit
    /// (per radian for angles).
    ///
    /// It is the matrix of Newton's method: the derivatives of the power that
    /// flows into the network, less those of the set points of `net`, which
    /// are not zero for loads that depend on the voltage.
    ///
    /// # Panics
    /// If `v` does not have one entry per bus.
    #[allow(clippy::type_complexity)]
    pub fn jacobian(
        &self,
        net: &Network,
        v: &[Complex64],
    ) -> Result<(&[(usize, usize)], Vec<f64>), PowerFlowError> {
        assert_eq!(v.len(), self.partition.kinds.len(), "one voltage per bus");
        let vm: Vec<f64> = v.iter().map(|v| v.norm()).collect();
        let mut values = vec![0.0; self.jac.nnz];
        self.fill_jacobian(v, &vm, &self.ybus.currents(v), &mut values);
        let s_spec = Injections::new(net, &self.partition.kinds)?;
        self.add_load_slopes(s_spec.slopes(&vm), &mut values);
        Ok((&self.jac_coords, values))
    }

    /// Solves the power flow for the current set points of `net`, which must
    /// have the structure this solver was prepared for.
    ///
    /// `warm_start` optionally supplies starting voltages (e.g. a previous
    /// solution). Magnitudes at PV and slack buses and angles at slack buses
    /// are always reset to their set points.
    ///
    /// With [`AcOptions::enforce_q_limits`], buses whose generators reach a
    /// reactive limit are switched to PQ and the problem is solved again (see
    /// the module documentation).
    pub fn solve(
        &self,
        net: &Network,
        options: &AcOptions,
        warm_start: Option<&[Complex64]>,
    ) -> Result<PowerFlowSolution, PowerFlowError> {
        self.solve_with(net, options, warm_start, &mut StartFactors::default())
    }

    /// [`Self::solve`] with factorizations to start from. They are left with the last
    /// ones computed.
    pub(crate) fn solve_with(
        &self,
        net: &Network,
        options: &AcOptions,
        warm_start: Option<&[Complex64]>,
        factors: &mut StartFactors,
    ) -> Result<PowerFlowSolution, PowerFlowError> {
        if net.structural_fingerprint() != self.fingerprint {
            return Err(PowerFlowError::StaleStructure);
        }
        let first = self.solve_fixed_types(net, options, warm_start, &mut factors.given_kinds)?;
        if options.enforce_q_limits {
            let factors = &mut factors.every_bus;
            self.enforce_q_limits(net, options, first.clone(), factors)
                .or_else(|e| self.settle_q_limits(net, options, first, factors).ok_or(e))
                .map_err(PowerFlowError::within_reactive_limits)
        } else {
            Ok(first)
        }
    }

    /// The solver for the same network with the branches `out` taken out of
    /// service, `net` being the network after that. Only the affected entries
    /// of `Y` change; bus kinds, patterns and ordering are kept, with explicit
    /// zeros where a connection is gone. `None` if the outage may split the
    /// network, which changes the bus kinds: use [`Self::new`].
    pub(crate) fn without_branches(&self, net: &Network, out: &[BranchId]) -> Option<Self> {
        // Branches that were out of service before change nothing.
        let zero = Complex64::new(0.0, 0.0);
        let out: Vec<BranchId> = out
            .iter()
            .copied()
            .filter(|b| self.ybus.branches[b.index()].yff != zero)
            .collect();
        if !self.in_one_piece(net, &out) {
            return None;
        }
        let mut solver = self.clone();
        solver.ybus.refresh(net, &out);
        solver.fingerprint = net.structural_fingerprint();
        Some(solver)
    }

    /// Whether the buses at both ends of each of these branches are still connected in
    /// `net`, by the branch itself or another way.
    pub(crate) fn in_one_piece(&self, net: &Network, branches: &[BranchId]) -> bool {
        branches.iter().all(|b| {
            let branch = &net.branches()[b.index()];
            branch.in_service || self.connected(net, branch.from.index(), branch.to.index())
        })
    }

    /// Takes over the state and the parameters of the branches `changed`, and the shunts at
    /// their ends. Nothing remains of what they were before.
    pub(crate) fn change_branches(&mut self, net: &Network, changed: &[BranchId]) {
        self.ybus.refresh_with_shunts(net, changed);
        self.fingerprint = net.structural_fingerprint();
    }

    /// Whether in-service branches of `net` connect two buses. `net` may have
    /// fewer branches in service than this solver's network, not more.
    fn connected(&self, net: &Network, from: usize, to: usize) -> bool {
        let branches = net.branches();
        let isolated = |i: usize| self.partition.kinds[i] == BusKind::Isolated;
        if isolated(from) {
            return false;
        }
        let mut seen = vec![false; self.partition.kinds.len()];
        let mut queue = std::collections::VecDeque::from([from]);
        seen[from] = true;
        while let Some(i) = queue.pop_front() {
            if i == to {
                return true;
            }
            for &b in self.ybus.branches_at(i) {
                let branch = &branches[b as usize];
                if branch.in_service {
                    let other = branch.from.index() + branch.to.index() - i;
                    if !isolated(other) && !std::mem::replace(&mut seen[other], true) {
                        queue.push_back(other);
                    }
                }
            }
        }
        false
    }

    /// The outer loop of reactive-limit enforcement, starting from the
    /// solution `sol` of the unmodified network.
    fn enforce_q_limits(
        &self,
        net: &Network,
        options: &AcOptions,
        mut sol: PowerFlowSolution,
        factors: &mut Option<LuFactors>,
    ) -> Result<PowerFlowSolution, PowerFlowError> {
        let islands = islands(net);
        let mut solver = None;
        let base = net.base_mva();
        let tol = Q_LIMIT_ENFORCE_TOL_MVAR / base;
        let mut held: Vec<Option<QLimit>> = vec![None; net.generators().len()];
        let mut work = net.clone();
        let mut iterations = sol.convergence.iterations;
        let mut history = sol.convergence.mismatch_history.clone();
        loop {
            let kinds = sol.bus_kinds.clone();
            let qg = generator_q_shares(&work, &kinds, &sol, &held);
            let mut violating: Vec<(usize, QLimit)> = Vec::new();
            for (k, g) in work.generators().iter().enumerate() {
                if !g.in_service || held[k].is_some() || kinds[g.bus.index()] == BusKind::Isolated {
                    continue;
                }
                if qg[k] > g.q_max_pu + tol {
                    violating.push((k, QLimit::Upper));
                } else if qg[k] < g.q_min_pu - tol {
                    violating.push((k, QLimit::Lower));
                }
            }
            if violating.is_empty() {
                break;
            }
            // MATPOWER's infeasibility test: every remaining generator at a
            // PV or slack bus violates a limit (and no other one does).
            let remaining: Vec<usize> = work
                .generators()
                .iter()
                .enumerate()
                .filter(|(k, g)| {
                    g.in_service
                        && held[*k].is_none()
                        && matches!(kinds[g.bus.index()], BusKind::Pv | BusKind::Slack)
                })
                .map(|(k, _)| k)
                .collect();
            if violating.iter().map(|v| v.0).eq(remaining.iter().copied()) {
                return Err(PowerFlowError::ReactiveLimitsInfeasible {
                    reason: format!(
                        "all {} remaining voltage-controlling generator(s) exceed their reactive limits",
                        remaining.len()
                    ),
                });
            }

            let mut switched = vec![false; kinds.len()];
            for &(k, limit) in &violating {
                held[k] = Some(limit);
                switched[work.generators()[k].bus.index()] = true;
            }
            let gens: Vec<(usize, BusId)> = work
                .generators()
                .iter()
                .enumerate()
                .map(|(k, g)| (k, g.bus))
                .collect();
            for (k, bus) in gens {
                if !switched[bus.index()] {
                    continue;
                }
                // Freeze the outputs just computed: the limit for held
                // generators, the current share for the others at the bus,
                // and the active output (which differs from the schedule only
                // at a slack bus).
                let g = work.generator_mut(GenId::new(k));
                g.q_pu = match held[k] {
                    Some(QLimit::Upper) => g.q_max_pu,
                    Some(QLimit::Lower) => g.q_min_pu,
                    None => qg[k],
                };
                if g.in_service {
                    g.p_pu = sol.gen_p_pu[k];
                }
            }
            for (i, &s) in switched.iter().enumerate() {
                let va = sol.va_rad[i];
                work.update_bus(BusId::new(i), |b| {
                    if s {
                        b.kind = BusKind::Pq;
                    }
                    // A promoted slack keeps the angle it has now, so the
                    // warm start below is consistent.
                    b.va_init_rad = va;
                });
            }
            let solver = match &mut solver {
                Some(solver) => solver,
                none => none.insert(self.for_any_kinds()?),
            };
            solver
                .set_kinds(&work, &islands, &[])
                .map_err(|e| match e {
                    PowerFlowError::InvalidNetwork { errors } => {
                        PowerFlowError::ReactiveLimitsInfeasible {
                            reason: format!(
                                "after switching buses to PQ the network is invalid: {}",
                                errors.first().map(|e| e.message.as_str()).unwrap_or("")
                            ),
                        }
                    }
                    other => other,
                })?;
            let v = sol.voltages();
            sol = solver
                .solve_fixed_types(&work, options, Some(&v), factors)
                .map_err(|e| e.after_iterations(iterations))?;
            iterations += sol.convergence.iterations;
            history.extend_from_slice(&sol.convergence.mismatch_history);
        }
        sol.convergence.iterations = iterations;
        sol.convergence.mismatch_history = history;

        // Keep the original slack angles where the slack moved.
        for &s in &self.partition.slack {
            if sol.bus_kinds[s] == BusKind::Slack {
                continue;
            }
            let shift = net.buses()[s].va_init_rad - sol.va_rad[s];
            if let Some(island) = islands.island_of[s] {
                for b in &islands.islands[island] {
                    sol.va_rad[b.index()] += shift;
                }
            }
            let promoted = islands.island_of[s]
                .and_then(|isl| {
                    islands.islands[isl]
                        .iter()
                        .find(|b| sol.bus_kinds[b.index()] == BusKind::Slack)
                })
                .map(|b| net.bus(*b).external_id.to_string())
                .unwrap_or_else(|| "none".into());
            sol.notices.push(Notice {
                code: "slack_reassigned",
                message: format!(
                    "slack bus {} reached a reactive limit and was switched to PQ; bus {} is the slack instead and absorbs the change in losses (angles still refer to bus {})",
                    net.buses()[s].external_id,
                    promoted,
                    net.buses()[s].external_id
                ),
            });
        }
        push_wrong_side(net, &self.partition.kinds, &mut sol);
        push_held(net, &held, &mut sol);
        Ok(sol)
    }

    /// Factors that turn the voltages `ws` of a warm start, by bus, so that every island
    /// has them relative to its own slack, whose voltage is in `v`. An island that an outage
    /// makes has another slack than `ws` was solved with, and the angle of that bus in the
    /// data can be far from the one it had. `None` if nothing turns.
    fn turns(&self, net: &Network, v: &[Complex64], ws: &[Complex64]) -> Option<Vec<Complex64>> {
        let turn = |s: usize| Complex64::from_polar(1.0, v[s].arg() - ws[s].arg());
        let fits = |s: usize| (turn(s) - 1.0).norm() < 1e-9;
        if self.partition.slack.iter().all(|&s| fits(s)) {
            return None;
        }
        let islands = islands(net);
        let mut turns = vec![Complex64::new(1.0, 0.0); v.len()];
        for island in &islands.islands {
            let is_slack = |s: &usize| self.partition.kinds[*s] == BusKind::Slack;
            let mut slacks = island.iter().map(|b| b.index()).filter(is_slack);
            // Of several slack buses, the voltages may fit one already.
            let Some(first) = slacks.next().filter(|s| !fits(*s)) else {
                continue;
            };
            if !slacks.any(fits) {
                for b in island {
                    turns[b.index()] = turn(first);
                }
            }
        }
        Some(turns)
    }

    /// A bus whose voltage is nothing and whose current does not balance. Without a load, or
    /// with one below the tolerance, a voltage of 0 solves the equations of the power, as
    /// 0 times any current is no power, but it is a short circuit that nobody asked for.
    fn collapsed(&self, v: &[Complex64], vm: &[f64], residual: &[f64]) -> Option<usize> {
        let m = &self.ybus.matrix;
        let off_balance = |i: usize| {
            let own = |r: Option<usize>| r.map_or(0.0, |r| residual[r]);
            let current = own(self.theta_idx[i]).hypot(own(self.vm_idx[i])) / vm[i];
            let from_neighbours: f64 = m
                .row_range(i)
                .filter(|&p| m.col(p) != i)
                .map(|p| (*m.value(p) * v[m.col(p)]).norm())
                .sum();
            current > 1e-2 * from_neighbours
        };
        let pq = self.partition.pq.iter().copied();
        pq.filter(|&i| vm[i] < 1e-3).find(|&i| off_balance(i))
    }

    /// Another way to a solution within the reactive limits, for when
    /// [`Self::enforce_q_limits`] finds none: that one never lets go of a generator, and what
    /// is over a limit at first may not be any more once others are held. Here the slack buses
    /// keep their role. A PV bus is held at the limit of its generators when they exceed it,
    /// and controls its voltage again when that has passed the set point to the side where the
    /// limit is no reason to be there. All buses change at once until that repeats itself,
    /// and from then on one at a time.
    ///
    /// If that leaves only slack buses outside their limits, they are held as well, from there
    /// on and one bus at a time. Such a bus keeps its angle and the balance of active power, and
    /// its magnitude becomes an unknown. At least one bus of its island must go on holding its
    /// voltage: with none, the equations often have a solution, but one that no
    /// network is operated in. `None` if this does not end, or ends outside a limit.
    fn settle_q_limits(
        &self,
        net: &Network,
        options: &AcOptions,
        mut sol: PowerFlowSolution,
        factors: &mut Option<LuFactors>,
    ) -> Option<PowerFlowSolution> {
        const VOLTAGE_TOL_PU: f64 = 1e-7;
        let tol = Q_LIMIT_ENFORCE_TOL_MVAR / net.base_mva();
        let n = net.buses().len();
        let units: Vec<usize> = (0..net.generators().len())
            .filter(|&k| net.generators()[k].in_service)
            .collect();
        let mut range = vec![(0.0, 0.0); n];
        for &k in &units {
            let g = &net.generators()[k];
            let (low, high) = &mut range[g.bus.index()];
            *low += g.q_min_pu;
            *high += g.q_max_pu;
        }
        let vset = voltage_setpoints(net, &self.partition.kinds);
        let mut state: Vec<Option<QLimit>> = vec![None; n];
        let mut seen = vec![state.clone()];
        let mut one_by_one = false;
        let mut may_change = self.partition.pv.clone();
        let mut slack_too = false;
        let mut iterations = sol.convergence.iterations;
        let mut history = sol.convergence.mismatch_history.clone();
        let mut work = net.clone();
        for &s in &self.partition.slack {
            work.update_bus(BusId::new(s), |b| b.kind = BusKind::Slack);
        }
        let islands = islands(net);
        let mut solver = self.for_any_kinds().ok()?;
        for _ in 0..4 * self.partition.pv.len() + 20 {
            let mut load = vec![0.0; n];
            for l in net.loads().iter().filter(|l| l.in_service) {
                load[l.bus.index()] += l.power_at(sol.vm_pu[l.bus.index()]).1;
            }
            // How far each bus is on the wrong side, and what it becomes.
            let mut changes: Vec<(f64, usize, Option<QLimit>)> = Vec::new();
            for &i in &may_change {
                let q = sol.q_injection_pu[i] + load[i];
                let above = vset[i].map_or(0.0, |v| sol.vm_pu[i] - v);
                match state[i] {
                    None if q > range[i].1 + tol => {
                        changes.push((q - range[i].1, i, Some(QLimit::Upper)));
                    }
                    None if q < range[i].0 - tol => {
                        changes.push((range[i].0 - q, i, Some(QLimit::Lower)));
                    }
                    Some(QLimit::Upper) if above > VOLTAGE_TOL_PU => changes.push((above, i, None)),
                    Some(QLimit::Lower) if -above > VOLTAGE_TOL_PU => {
                        changes.push((-above, i, None));
                    }
                    _ => {}
                }
            }
            if changes.is_empty() {
                let settled = self.settled(net, &sol, &work, &state, iterations, &history);
                let slack = &self.partition.slack;
                let beyond = |&i: &usize| {
                    let q = sol.q_injection_pu[i] + load[i];
                    !(range[i].0 - tol..=range[i].1 + tol).contains(&q)
                };
                if settled.is_some() || slack_too || !slack.iter().any(beyond) {
                    return settled;
                }
                // The slack buses may be held from here on, and the loop goes on from this state.
                slack_too = true;
                one_by_one = true;
                may_change.extend_from_slice(slack);
                seen = vec![state.clone()];
                continue;
            }
            if one_by_one {
                // First what is over a limit, then what no longer has to be held. Once the slack
                // buses can be held the other way round, so that some bus holds a voltage.
                let later = |to: Option<QLimit>| to.is_some() == slack_too;
                changes.sort_by(|a, b| later(a.2).cmp(&later(b.2)).then(b.0.total_cmp(&a.0)));
                changes.truncate(1);
            }
            if let (true, &[(_, i, Some(limit))]) = (slack_too, &changes[..]) {
                let from_set_point = |j: usize| vset[j].map_or(0.0, |v| (sol.vm_pu[j] - v).abs());
                let release = self.instead_of_the_last(net, &state, i, limit, from_set_point)?;
                changes.extend(release.map(|j| (0.0, j, None)));
            }
            for (_, i, to) in changes {
                state[i] = to;
                work.update_bus(BusId::new(i), |b| {
                    b.kind = match (self.partition.kinds[i], to) {
                        (BusKind::Slack, _) => BusKind::Slack,
                        (_, Some(_)) => BusKind::Pq,
                        (_, None) => BusKind::Pv,
                    };
                });
                for &k in units
                    .iter()
                    .filter(|&&k| net.generators()[k].bus.index() == i)
                {
                    let g = &net.generators()[k];
                    work.generator_mut(GenId::new(k)).q_pu = match to {
                        Some(QLimit::Upper) => g.q_max_pu,
                        Some(QLimit::Lower) => g.q_min_pu,
                        None => g.q_pu,
                    };
                }
            }
            if seen.contains(&state) {
                if one_by_one {
                    return None;
                }
                one_by_one = true;
                seen.clear();
            }
            seen.push(state.clone());
            let slack = self.partition.slack.iter().copied();
            let free: Vec<usize> = slack.filter(|&i| state[i].is_some()).collect();
            let start = sol.voltages();
            solver.set_kinds(&work, &islands, &free).ok()?;
            sol = solver
                .solve_fixed_types(&work, options, Some(&start), factors)
                .ok()?;
            iterations += sol.convergence.iterations;
            history.extend_from_slice(&sol.convergence.mismatch_history);
        }
        None
    }

    /// When bus `i` is to be held at `limit`: the bus to let go of at the same time, if `i` is
    /// the last one of its island that holds its voltage. That is one held at the other limit,
    /// where the voltage is going to pass the set point first. `Some(None)` if others hold their
    /// voltage, `None` if there is nothing to let go of: every generator is at the same limit.
    fn instead_of_the_last(
        &self,
        net: &Network,
        state: &[Option<QLimit>],
        i: usize,
        limit: QLimit,
        from_set_point: impl Fn(usize) -> f64,
    ) -> Option<Option<usize>> {
        let island_of = islands(net).island_of;
        let controls = self.partition.pv.iter().chain(&self.partition.slack);
        let others = controls
            .copied()
            .filter(|&j| j != i && island_of[j] == island_of[i]);
        if others.clone().any(|j| state[j].is_none()) {
            return Some(None);
        }
        others
            .filter(|&j| state[j] != Some(limit))
            .min_by(|&a, &b| from_set_point(a).total_cmp(&from_set_point(b)))
            .map(Some)
    }

    /// The end of [`Self::settle_q_limits`]: the solution with its notices, if the slack
    /// buses, and generators that control no voltage, are within their limits too.
    fn settled(
        &self,
        net: &Network,
        sol: &PowerFlowSolution,
        work: &Network,
        state: &[Option<QLimit>],
        iterations: usize,
        history: &[f64],
    ) -> Option<PowerFlowSolution> {
        let tol = Q_LIMIT_ENFORCE_TOL_MVAR / net.base_mva();
        let units = || net.generators().iter().enumerate();
        let held: Vec<Option<QLimit>> = units()
            .map(|(_, g)| state[g.bus.index()].filter(|_| g.in_service))
            .collect();
        let q = generator_q_shares(work, &sol.bus_kinds, sol, &held);
        let live =
            |g: &Generator| g.in_service && sol.bus_kinds[g.bus.index()] != BusKind::Isolated;
        if units().any(|(k, g)| {
            live(g) && held[k].is_none() && !(g.q_min_pu - tol..=g.q_max_pu + tol).contains(&q[k])
        }) {
            return None;
        }
        let mut sol = sol.clone();
        sol.convergence.iterations = iterations;
        sol.convergence.mismatch_history = history.to_vec();
        sol.notices.push(Notice {
            code: "reactive_limits_released",
            message: "holding every generator that reached a reactive limit led to no solution; in this one the generators whose limit no longer binds control their voltage again, and the slack buses are as given".into(),
        });
        for &i in &self.partition.slack {
            let Some(limit) = state[i] else { continue };
            let island_of = islands(net).island_of;
            let bus = net.buses()[i].external_id;
            let left = |j: &&usize| state[**j].is_none() && island_of[**j] == island_of[i];
            let controls = self.partition.pv.iter().chain(&self.partition.slack);
            let holding = match controls.filter(left).count() {
                1 => "1 other bus still controls its voltage".to_string(),
                k => format!("{k} other buses still control their voltage"),
            };
            sol.notices.push(Notice {
                code: "slack_at_reactive_limit",
                message: format!(
                    "slack bus {bus} is at its {} reactive limit too: it keeps its angle and covers the balance of active power, but its voltage is {:.4} pu and not its set point; {holding}",
                    limit.name(),
                    sol.vm_pu[i],
                ),
            });
        }
        push_held(net, &held, &mut sol);
        Some(sol)
    }

    /// One Newton–Raphson solve with the bus types of this solver's structure, which must be
    /// those of `net`.
    fn solve_fixed_types(
        &self,
        net: &Network,
        options: &AcOptions,
        warm_start: Option<&[Complex64]>,
        factors: &mut Option<LuFactors>,
    ) -> Result<PowerFlowSolution, PowerFlowError> {
        crate::interrupt::checkpoint();
        let part = &self.partition;
        let n = part.kinds.len();
        let s_spec = Injections::new(net, &part.kinds)?;
        let mut v = initial_voltages(net, &part.kinds, options.initialization);
        if let Some(ws) = warm_start {
            if ws.len() != n {
                return Err(PowerFlowError::InvalidWarmStart(format!(
                    "{} voltages for {n} buses",
                    ws.len()
                )));
            }
            if ws.iter().any(|z| !(z.re.is_finite() && z.im.is_finite())) {
                return Err(PowerFlowError::InvalidWarmStart(
                    "non-finite voltage".into(),
                ));
            }
            let vset = voltage_setpoints(net, &part.kinds);
            let turn = self.turns(net, &v, ws);
            for i in 0..n {
                let start = turn.as_ref().map_or(ws[i], |t| ws[i] * t[i]);
                v[i] = match part.kinds[i] {
                    BusKind::Slack if self.vm_idx[i].is_some() => {
                        Complex64::from_polar(start.norm(), v[i].arg())
                    }
                    BusKind::Isolated | BusKind::Slack => v[i],
                    BusKind::Pv => {
                        Complex64::from_polar(vset[i].unwrap_or(start.norm()), start.arg())
                    }
                    BusKind::Pq => start,
                };
            }
        }
        let mut vm: Vec<f64> = v.iter().map(|z| z.norm()).collect();
        let mut va: Vec<f64> = v.iter().map(|z| z.arg()).collect();
        // Keep slack angles exactly as specified (arg() would wrap them).
        for &s in &part.slack {
            va[s] = net.buses()[s].va_init_rad;
        }
        for i in 0..n {
            if part.kinds[i] == BusKind::Pq && !(vm[i] > 0.0) {
                vm[i] = 1.0;
            }
        }

        let mut f = vec![0.0; self.dim];
        let mut currents = self.ybus.currents(&v);
        let mut norm = self.mismatch(&v, &currents, &s_spec.at(&vm), &mut f);
        let mut history = vec![norm.0];
        let mut iterations = 0;
        let mut jac_values = vec![0.0; self.jac.nnz];
        for &p in &self.known {
            jac_values[p as usize] = 1.0;
        }

        while !(norm.0 < options.tolerance_pu) {
            if !norm.0.is_finite() {
                return Err(PowerFlowError::Diverged {
                    iteration: iterations,
                    reason: "non-finite power mismatch".into(),
                    mismatch_history: history,
                });
            }
            if iterations >= options.max_iterations {
                return Err(PowerFlowError::NotConverged {
                    iterations,
                    max_mismatch_pu: norm.0,
                    worst_bus: net.buses()[norm.1].external_id,
                    tolerance_pu: options.tolerance_pu,
                    mismatch_history: history,
                });
            }
            iterations += 1;

            self.fill_jacobian(&v, &vm, &currents, &mut jac_values);
            self.add_load_slopes(s_spec.slopes(&vm), &mut jac_values);
            let context = || format!("Jacobian at iteration {iterations}");
            // The pivots of the previous Jacobian nearly always serve this one.
            let reused = factors.as_mut().is_some_and(|f| f.refactor(&jac_values));
            if !reused {
                *factors = None;
                let fresh = self.lu.factor(&jac_values);
                *factors = Some(fresh.map_err(|source| PowerFlowError::Linear {
                    context: context(),
                    source,
                })?);
            }
            let current = factors.as_ref().expect("just computed");
            for x in f.iter_mut() {
                *x = -*x;
            }
            current
                .solve_in_place(&mut f)
                .map_err(|source| PowerFlowError::Linear {
                    context: context(),
                    source,
                })?;

            for &i in &part.pvpq {
                va[i] += f[self.theta_idx[i].expect("pvpq has angle unknowns")];
            }
            for &i in &part.pq {
                vm[i] += f[self.vm_idx[i].expect("pq has magnitude unknowns")];
                if !(vm[i] > 0.0) {
                    return Err(PowerFlowError::Diverged {
                        iteration: iterations,
                        reason: format!(
                            "voltage magnitude at bus {} became non-positive ({})",
                            net.buses()[i].external_id,
                            vm[i]
                        ),
                        mismatch_history: history,
                    });
                }
            }
            for i in 0..n {
                if part.kinds[i] != BusKind::Isolated {
                    v[i] = Complex64::from_polar(vm[i], va[i]);
                }
            }
            currents = self.ybus.currents(&v);
            norm = self.mismatch(&v, &currents, &s_spec.at(&vm), &mut f);
            history.push(norm.0);
        }
        if let Some(i) = self.collapsed(&v, &vm, &f) {
            return Err(PowerFlowError::Diverged {
                iteration: iterations,
                reason: format!(
                    "the voltage at bus {} went to zero; the starting voltages may be far from the solution",
                    net.buses()[i].external_id
                ),
                mismatch_history: history,
            });
        }

        Ok(self.finish(
            net,
            &v,
            &vm,
            &va,
            &currents,
            iterations,
            norm.0,
            options.tolerance_pu,
            history,
        ))
    }

    /// Fills `f` with the residual and returns `(‖f‖_∞, bus with the largest entry)`.
    pub(crate) fn mismatch(
        &self,
        v: &[Complex64],
        currents: &[Complex64],
        s_spec: &[Complex64],
        f: &mut [f64],
    ) -> (f64, usize) {
        let mut worst = (0.0_f64, 0usize);
        // A slack bus has an equation only if its reactive power is given.
        let slack = self.partition.slack.iter();
        let slack = slack.filter(|&&i| self.vm_idx[i].is_some());
        for &i in self.partition.pvpq.iter().chain(slack) {
            let ds = v[i] * currents[i].conj() - s_spec[i];
            let mut local = 0.0;
            if let Some(p) = self.theta_idx[i] {
                f[p] = ds.re;
                local = ds.re.abs();
            }
            if let Some(q) = self.vm_idx[i] {
                f[q] = ds.im;
                local = local.max(ds.im.abs());
            }
            // NaN must propagate into the norm so divergence is detected.
            if local > worst.0 || local.is_nan() {
                worst = (local, i);
                if local.is_nan() {
                    return (f64::NAN, i);
                }
            }
        }
        worst
    }

    /// Writes the Jacobian values (CSC order) for the voltages `v`.
    pub(crate) fn fill_jacobian(
        &self,
        v: &[Complex64],
        vm: &[f64],
        currents: &[Complex64],
        values: &mut [f64],
    ) {
        let m = &self.ybus.matrix;
        let j = Complex64::new(0.0, 1.0);
        for (p, slot) in self.jac.slots.iter().enumerate() {
            if *slot == [NONE; 4] {
                continue;
            }
            let i = self.ybus_rows[p] as usize;
            let k = m.col(p);
            let yv = (*m.value(p) * v[k]).conj();
            let mut ds_dva = -j * v[i] * yv;
            let mut ds_dvm = v[i] * yv / vm[k];
            if i == k {
                ds_dva += j * v[i] * currents[i].conj();
                ds_dvm += currents[i].conj() * v[i] / vm[i];
            }
            let parts = [ds_dva.re, ds_dvm.re, ds_dva.im, ds_dvm.im];
            for block in 0..4 {
                if slot[block] != NONE {
                    values[slot[block] as usize] = parts[block];
                }
            }
        }
    }

    /// Subtracts `dS_spec,i/d|V_i|` from the Jacobian values.
    pub(crate) fn add_load_slopes(
        &self,
        slopes: impl Iterator<Item = (usize, Complex64)>,
        values: &mut [f64],
    ) {
        let m = &self.ybus.matrix;
        for (i, slope) in slopes {
            let own = m.row_range(i).find(|&p| m.col(p) == i);
            let slot = self.jac.slots[own.expect("Y has its diagonal")];
            for (block, part) in [(1, slope.re), (3, slope.im)] {
                if slot[block] != NONE {
                    values[slot[block] as usize] -= part;
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn finish(
        &self,
        net: &Network,
        v: &[Complex64],
        vm: &[f64],
        va: &[f64],
        currents: &[Complex64],
        iterations: usize,
        max_mismatch: f64,
        tolerance: f64,
        history: Vec<f64>,
    ) -> PowerFlowSolution {
        let kinds = &self.partition.kinds;
        let s_calc: Vec<Complex64> = v.iter().zip(currents).map(|(v, i)| v * i.conj()).collect();
        let p_calc: Vec<f64> = s_calc.iter().map(|s| s.re).collect();
        let q_calc: Vec<f64> = s_calc.iter().map(|s| s.im).collect();
        let (gen_p, gen_q, notices) = dispatch_generators(net, kinds, &p_calc, Some((&q_calc, vm)));
        let branch_flows = self
            .ybus
            .branches
            .iter()
            .zip(net.branches())
            .map(|(y, br)| {
                if !br.in_service {
                    return BranchFlow::default();
                }
                let (sf, st) = y.flows(v);
                BranchFlow {
                    p_from_pu: sf.re,
                    q_from_pu: sf.im,
                    p_to_pu: st.re,
                    q_to_pu: st.im,
                }
            })
            .collect();
        let isolated = |i: usize| kinds[i] == BusKind::Isolated;
        PowerFlowSolution {
            method: Method::AcNewtonRaphson,
            vm_pu: (0..vm.len())
                .map(|i| if isolated(i) { 0.0 } else { vm[i] })
                .collect(),
            va_rad: (0..va.len())
                .map(|i| if isolated(i) { 0.0 } else { va[i] })
                .collect(),
            bus_kinds: kinds.clone(),
            p_injection_pu: p_calc,
            q_injection_pu: q_calc,
            gen_p_pu: gen_p,
            gen_q_pu: gen_q,
            branch_flows,
            convergence: Convergence {
                iterations,
                max_mismatch_pu: max_mismatch,
                tolerance_pu: tolerance,
                mismatch_history: history,
            },
            notices,
        }
    }
}

/// A notice for every generator held at a reactive limit.
fn push_held(net: &Network, held: &[Option<QLimit>], sol: &mut PowerFlowSolution) {
    for (k, limit) in held.iter().enumerate() {
        let Some(limit) = limit else { continue };
        let g = &net.generators()[k];
        let value = match limit {
            QLimit::Upper => g.q_max_pu,
            QLimit::Lower => g.q_min_pu,
        };
        let name = limit.name();
        let bus_now = match sol.bus_kinds[g.bus.index()] {
            BusKind::Slack => "it no longer controls the voltage of its bus",
            _ => "its bus is now PQ",
        };
        sol.notices.push(Notice {
            code: "reactive_limit_enforced",
            message: format!(
                "generator {} at bus {} held at its {name} reactive limit Q = {value} pu; {bus_now}",
                k + 1,
                net.bus(g.bus).external_id
            ),
        });
    }
}

/// Distance from a set point, and room to a reactive limit, that count for the notice
/// `held_on_wrong_side`, in pu.
const WRONG_SIDE_TOL_PU: f64 = 1e-5;

/// A notice if generators are held at a limit that no longer explains the voltage of their
/// bus: below the set point with room to produce more, or above it with room to produce less.
/// `kinds` are the bus kinds before any switch.
fn push_wrong_side(net: &Network, kinds: &[BusKind], sol: &mut PowerFlowSolution) {
    let vset = voltage_setpoints(net, kinds);
    let mut found: Vec<(usize, f64)> = Vec::new();
    for (i, set) in vset.iter().enumerate() {
        let Some(set) = set else { continue };
        let off = sol.vm_pu[i] - set;
        if off.abs() <= WRONG_SIDE_TOL_PU {
            continue;
        }
        let has_room = net.generators().iter().zip(&sol.gen_q_pu).any(|(g, &q)| {
            g.in_service
                && g.bus.index() == i
                && if off < 0.0 {
                    q < g.q_max_pu - WRONG_SIDE_TOL_PU
                } else {
                    q > g.q_min_pu + WRONG_SIDE_TOL_PU
                }
        });
        if has_room {
            found.push((i, off));
        }
    }
    if found.is_empty() {
        return;
    }
    found.sort_by(|a, b| b.1.abs().total_cmp(&a.1.abs()));
    let mut list: Vec<String> = found
        .iter()
        .take(5)
        .map(|&(i, off)| {
            let side = if off < 0.0 { "below" } else { "above" };
            format!(
                "bus {} ({:.4} pu {side})",
                net.buses()[i].external_id,
                off.abs()
            )
        })
        .collect();
    if found.len() > list.len() {
        list.push(format!("and {} more", found.len() - list.len()));
    }
    sol.notices.push(Notice {
        code: "held_on_wrong_side",
        message: format!(
            "generators are held at a reactive limit although they have room to bring the voltage back to its set point: {}. The method, that of MATPOWER, never releases a generator; with these released the solution can differ",
            list.join(", ")
        ),
    });
}

/// Reactive output of every in-service generator that is not held at a limit,
/// as MATPOWER `pfsoln` assigns it: the bus total (computed injection plus
/// local load, minus held generators) shared in proportion to the reactive
/// ranges. Used only to detect limit violations; zero elsewhere.
fn generator_q_shares(
    net: &Network,
    kinds: &[BusKind],
    sol: &PowerFlowSolution,
    held: &[Option<QLimit>],
) -> Vec<f64> {
    let n = kinds.len();
    let mut total = sol.q_injection_pu.clone();
    for l in net.loads() {
        if l.in_service {
            total[l.bus.index()] += l.power_at(sol.vm_pu[l.bus.index()]).1;
        }
    }
    let mut free_at: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (k, g) in net.generators().iter().enumerate() {
        let i = g.bus.index();
        if !g.in_service || kinds[i] == BusKind::Isolated {
            continue;
        }
        if held[k].is_some() {
            total[i] -= g.q_pu;
        } else {
            free_at[i].push(k);
        }
    }
    let mut q = vec![0.0; net.generators().len()];
    for i in 0..n {
        if !free_at[i].is_empty() {
            share_reactive(net, &free_at[i], total[i], &mut q);
        }
    }
    q
}

/// Convenience: validate, prepare and solve an AC power flow in one call.
pub fn solve_ac(net: &Network, options: &AcOptions) -> Result<PowerFlowSolution, PowerFlowError> {
    AcPowerFlow::new(net)?.solve(net, options, None)
}
