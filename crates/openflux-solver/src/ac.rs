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
//! * Constant-power loads, no generator reactive-limit enforcement (limits are
//!   checked and reported as notices), no voltage-dependent loads, no
//!   remote voltage control: identical to MATPOWER `runpf` defaults.
//! * Convergence is local and quadratic near the solution. Far from it (heavy
//!   loading, poor initial point) Newton's method may fail; no step control or
//!   continuation is applied in this release.
//!
//! # Incremental use
//!
//! [`AcPowerFlow::new`] performs everything that depends only on the network
//! structure: validation, bus partition, `Y` assembly, the Jacobian sparsity
//! pattern and the symbolic LU analysis. [`AcPowerFlow::solve`] reuses them, so
//! a re-solve after a set-point change costs only numeric factorizations, and
//! can be warm-started from a previous solution.

use num_complex::Complex64;
use openflux_core::{BusKind, Network};

use crate::error::PowerFlowError;
use crate::problem::{
    BusPartition, Initialization, checked_partition, initial_voltages, specified_injections,
    voltage_setpoints,
};
use crate::solution::{BranchFlow, Convergence, Method, PowerFlowSolution, dispatch_generators};
use crate::sparse::{CscPattern, SparseLu};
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
}

impl Default for AcOptions {
    fn default() -> Self {
        Self {
            tolerance_pu: 1e-8,
            max_iterations: 10,
            initialization: Initialization::CaseData,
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

/// A Newton–Raphson power flow prepared for one network structure.
#[derive(Clone, Debug)]
pub struct AcPowerFlow {
    fingerprint: u64,
    partition: BusPartition,
    ybus: Ybus,
    /// Row of the `Y` entry at each storage position (CSR stores only columns).
    ybus_rows: Vec<u32>,
    /// Unknown index of `θ_i` (= index of equation `P_i`), per bus.
    theta_idx: Vec<Option<usize>>,
    /// Unknown index of `|V_i|` (= index of equation `Q_i`), per bus.
    vm_idx: Vec<Option<usize>>,
    dim: usize,
    jac: JacobianMap,
    lu: SparseLu,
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

        let m = &ybus.matrix;
        let mut ybus_rows = vec![0u32; m.nnz()];
        let mut coords = Vec::with_capacity(4 * m.nnz());
        let mut owners = Vec::with_capacity(4 * m.nnz());
        for i in 0..n {
            for p in m.row_range(i) {
                ybus_rows[p] = i as u32;
                let k = m.col(p);
                let rows = [theta_idx[i], theta_idx[i], vm_idx[i], vm_idx[i]];
                let cols = [theta_idx[k], vm_idx[k], theta_idx[k], vm_idx[k]];
                for block in 0..4 {
                    if let (Some(r), Some(c)) = (rows[block], cols[block]) {
                        coords.push((r, c));
                        owners.push((p, block));
                    }
                }
            }
        }
        let (pattern, pos) = CscPattern::from_coordinates(dim, &coords);
        let mut slots = vec![[NONE; 4]; m.nnz()];
        for (e, &(p, block)) in owners.iter().enumerate() {
            slots[p][block] = pos[e] as u32;
        }
        let lu = SparseLu::analyze(&pattern).map_err(|source| PowerFlowError::Linear {
            context: "Jacobian symbolic analysis".into(),
            source,
        })?;

        Ok(Self {
            fingerprint: net.structural_fingerprint(),
            partition,
            ybus,
            ybus_rows,
            theta_idx,
            vm_idx,
            dim,
            jac: JacobianMap {
                slots,
                nnz: pattern.nnz(),
            },
            lu,
        })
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

    /// Solves the power flow for the current set points of `net`, which must
    /// have the structure this solver was prepared for.
    ///
    /// `warm_start` optionally supplies starting voltages (e.g. a previous
    /// solution). Magnitudes at PV and slack buses and angles at slack buses
    /// are always reset to their set points.
    pub fn solve(
        &self,
        net: &Network,
        options: &AcOptions,
        warm_start: Option<&[Complex64]>,
    ) -> Result<PowerFlowSolution, PowerFlowError> {
        if net.structural_fingerprint() != self.fingerprint {
            return Err(PowerFlowError::StaleStructure);
        }
        let part = &self.partition;
        let n = part.kinds.len();
        let s_spec = specified_injections(net, &part.kinds)?;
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
            for i in 0..n {
                v[i] = match part.kinds[i] {
                    BusKind::Isolated | BusKind::Slack => v[i],
                    BusKind::Pv => {
                        Complex64::from_polar(vset[i].unwrap_or(ws[i].norm()), ws[i].arg())
                    }
                    BusKind::Pq => ws[i],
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
        let mut norm = self.mismatch(&v, &currents, &s_spec, &mut f);
        let mut history = vec![norm.0];
        let mut iterations = 0;
        let mut jac_values = vec![0.0; self.jac.nnz];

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
            let context = || format!("Jacobian at iteration {iterations}");
            let factors = self
                .lu
                .factor(&jac_values)
                .map_err(|source| PowerFlowError::Linear {
                    context: context(),
                    source,
                })?;
            for x in f.iter_mut() {
                *x = -*x;
            }
            factors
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
            norm = self.mismatch(&v, &currents, &s_spec, &mut f);
            history.push(norm.0);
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
    fn mismatch(
        &self,
        v: &[Complex64],
        currents: &[Complex64],
        s_spec: &[Complex64],
        f: &mut [f64],
    ) -> (f64, usize) {
        let mut worst = (0.0_f64, 0usize);
        for &i in &self.partition.pvpq {
            let ds = v[i] * currents[i].conj() - s_spec[i];
            let r = self.theta_idx[i].expect("pvpq has P equations");
            f[r] = ds.re;
            let mut local = ds.re.abs();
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
    fn fill_jacobian(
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

    #[allow(clippy::too_many_arguments)]
    fn finish(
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
        let (gen_p, gen_q, notices) = dispatch_generators(net, kinds, &p_calc, Some(&q_calc));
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

/// Convenience: validate, prepare and solve an AC power flow in one call.
pub fn solve_ac(net: &Network, options: &AcOptions) -> Result<PowerFlowSolution, PowerFlowError> {
    AcPowerFlow::new(net)?.solve(net, options, None)
}
