//! DC power flow.
//!
//! # Formulation
//!
//! The DC approximation assumes flat voltage magnitudes (`|V| = 1` pu),
//! lossless branches (`r ≪ x`) and small angle differences
//! (`sin(θ_f − θ_t) ≈ θ_f − θ_t`). Under these assumptions the active power
//! entering branch `k` at its from end is linear in the bus angles:
//!
//! ```text
//! P_f,k = b_k (θ_f − θ_t − φ_k),     b_k = 1 / (x_k τ_k)
//! ```
//!
//! with tap ratio `τ_k` and phase shift `φ_k`. Collecting all branches gives
//! (MATPOWER manual, section 4.1; `makeBdc`, `dcpf`):
//!
//! ```text
//! P_bus = B θ + P_shift + G_sh,       P_shift,i = Σ_k (±) (−b_k φ_k)
//! ```
//!
//! where `G_sh` is the shunt conductance (the active power a shunt draws at
//! 1 pu). The angles at slack buses are fixed to their data values; the
//! remaining angles solve
//!
//! ```text
//! B[r, r] θ[r] = P_spec[r] − P_shift[r] − G_sh[r] − B[r, s] θ[s]
//! ```
//!
//! with `r` the non-slack buses and `s` the slack buses. The slack injection is
//! then `B[s, :] θ + P_shift[s] + G_sh[s]`.
//!
//! # Assumptions and limitations
//!
//! * Reactive power, voltage magnitudes and losses are ignored.
//! * Every in-service branch needs non-zero reactance.
//! * The reduced matrix `B[r, r]` is nonsingular when every island has a slack
//!   bus (guaranteed by validation) and branch susceptances do not cancel
//!   exactly. It is not assumed symmetric positive definite (negative
//!   reactances from series compensation are allowed), so a general sparse LU
//!   is used.
//!
//! # Incremental use
//!
//! [`DcPowerFlow::new`] assembles and *numerically* factorizes `B[r, r]`, which
//! depends only on the network structure. [`DcPowerFlow::solve`] then costs one
//! sparse forward/backward substitution, so re-solving after load or
//! generation changes is cheap.

use openflux_core::{BusKind, Network};

use crate::error::PowerFlowError;
use crate::lu::{LuFactors, SparseLu};
use crate::problem::{BusPartition, checked_partition, specified_injections};
use crate::solution::{BranchFlow, Convergence, Method, PowerFlowSolution, dispatch_generators};
use crate::sparse::{CscPattern, Csr};

/// A DC power flow prepared for one network structure.
pub struct DcPowerFlow {
    fingerprint: u64,
    pub(crate) partition: BusPartition,
    /// Full `B` (n × n).
    bbus: Csr<f64>,
    /// `b_k` per branch (0 if out of service).
    pub(crate) branch_b: Vec<f64>,
    /// Phase-shift injection `P_shift` per bus.
    p_shift: Vec<f64>,
    /// Shunt conductance per bus.
    g_shunt: Vec<f64>,
    /// Position of each bus in the reduced system (non-slack energized buses).
    reduced_index: Vec<Option<usize>>,
    factors: LuFactors,
}

impl DcPowerFlow {
    /// Validates the network, assembles `B` and factorizes its reduced part.
    pub fn new(net: &Network) -> Result<Self, PowerFlowError> {
        let (partition, _report) = checked_partition(net)?;
        let n = net.buses().len();
        let mut branch_b = vec![0.0; net.branches().len()];
        let mut p_shift = vec![0.0; n];
        let mut triplets = Vec::with_capacity(4 * net.branches().len() + n);
        for i in 0..n {
            triplets.push((i, i, 0.0));
        }
        for (k, br) in net.branches().iter().enumerate() {
            if !br.in_service {
                continue;
            }
            if br.x_pu == 0.0 {
                return Err(PowerFlowError::ZeroReactance { branch: k + 1 });
            }
            let b = 1.0 / (br.x_pu * br.tap_ratio);
            branch_b[k] = b;
            let (f, t) = (br.from.index(), br.to.index());
            triplets.extend([(f, f, b), (f, t, -b), (t, f, -b), (t, t, b)]);
            let pf_shift = -b * br.phase_shift_rad;
            p_shift[f] += pf_shift;
            p_shift[t] -= pf_shift;
        }
        let bbus = Csr::from_triplets(n, n, triplets);
        let mut g_shunt = vec![0.0; n];
        for sh in net.shunts() {
            if sh.in_service && partition.kinds[sh.bus.index()] != BusKind::Isolated {
                g_shunt[sh.bus.index()] += sh.g_pu;
            }
        }

        let mut reduced_index = vec![None; n];
        for (r, &i) in partition.pvpq.iter().enumerate() {
            reduced_index[i] = Some(r);
        }
        let mut coords = Vec::new();
        let mut vals = Vec::new();
        for &i in &partition.pvpq {
            for p in bbus.row_range(i) {
                if let Some(c) = reduced_index[bbus.col(p)] {
                    coords.push((reduced_index[i].expect("pvpq is reduced"), c));
                    vals.push(*bbus.value(p));
                }
            }
        }
        let (pattern, pos) = CscPattern::from_coordinates(partition.pvpq.len(), &coords);
        let mut values = vec![0.0; pattern.nnz()];
        for (k, v) in vals.into_iter().enumerate() {
            values[pos[k]] = v;
        }
        let linear = |source| PowerFlowError::Linear {
            context: "DC susceptance matrix".into(),
            source,
        };
        let factors = SparseLu::analyze(&pattern)
            .and_then(|lu| lu.factor(&values))
            .map_err(linear)?;

        Ok(Self {
            fingerprint: net.structural_fingerprint(),
            partition,
            bbus,
            branch_b,
            p_shift,
            g_shunt,
            reduced_index,
            factors,
        })
    }

    /// Angles of all buses (radians) when 1 pu enters at bus `from` and leaves at
    /// bus `to`, with the slack angles held at zero: `B⁻¹ (e_from − e_to)`.
    pub(crate) fn transfer_angles(
        &self,
        from: usize,
        to: usize,
    ) -> Result<Vec<f64>, PowerFlowError> {
        let mut rhs = vec![0.0; self.partition.pvpq.len()];
        for (bus, power) in [(from, 1.0), (to, -1.0)] {
            if let Some(r) = self.reduced_index[bus] {
                rhs[r] += power;
            }
        }
        self.factors
            .solve_in_place(&mut rhs)
            .map_err(|source| PowerFlowError::Linear {
                context: "distribution factors".into(),
                source,
            })?;
        Ok(self
            .reduced_index
            .iter()
            .map(|r| r.map_or(0.0, |r| rhs[r]))
            .collect())
    }

    /// Solves for the current load and generation set points of `net`, which
    /// must have the same structure as the network this solver was prepared for.
    pub fn solve(&self, net: &Network) -> Result<PowerFlowSolution, PowerFlowError> {
        if net.structural_fingerprint() != self.fingerprint {
            return Err(PowerFlowError::StaleStructure);
        }
        let part = &self.partition;
        let n = part.kinds.len();
        let s_spec = specified_injections(net, &part.kinds)?;
        let mut theta = vec![0.0; n];
        for &s in &part.slack {
            theta[s] = net.buses()[s].va_init_rad;
        }
        let mut rhs = vec![0.0; part.pvpq.len()];
        for (r, &i) in part.pvpq.iter().enumerate() {
            let mut v = s_spec[i].re - self.p_shift[i] - self.g_shunt[i];
            for p in self.bbus.row_range(i) {
                let j = self.bbus.col(p);
                if self.reduced_index[j].is_none() {
                    v -= self.bbus.value(p) * theta[j];
                }
            }
            rhs[r] = v;
        }
        self.factors
            .solve_in_place(&mut rhs)
            .map_err(|source| PowerFlowError::Linear {
                context: "DC solve".into(),
                source,
            })?;
        for (r, &i) in part.pvpq.iter().enumerate() {
            theta[i] = rhs[r];
        }

        // Net injections from the solved angles: P = Bθ + P_shift + G_sh.
        let mut p_calc = vec![0.0; n];
        let mut residual: f64 = 0.0;
        for i in 0..n {
            if part.kinds[i] == BusKind::Isolated {
                continue;
            }
            let bt: f64 = self
                .bbus
                .row_range(i)
                .map(|p| self.bbus.value(p) * theta[self.bbus.col(p)])
                .sum();
            p_calc[i] = bt + self.p_shift[i] + self.g_shunt[i];
            if part.kinds[i] != BusKind::Slack {
                residual = residual.max((p_calc[i] - s_spec[i].re).abs());
            }
        }
        let (gen_p, gen_q, notices) = dispatch_generators(net, &part.kinds, &p_calc, None);

        let branch_flows = net
            .branches()
            .iter()
            .enumerate()
            .map(|(k, br)| {
                if !br.in_service {
                    return BranchFlow::default();
                }
                let pf = self.branch_b[k]
                    * (theta[br.from.index()] - theta[br.to.index()] - br.phase_shift_rad);
                BranchFlow {
                    p_from_pu: pf,
                    q_from_pu: 0.0,
                    p_to_pu: -pf,
                    q_to_pu: 0.0,
                }
            })
            .collect();

        Ok(PowerFlowSolution {
            method: Method::Dc,
            vm_pu: part
                .kinds
                .iter()
                .map(|k| if *k == BusKind::Isolated { 0.0 } else { 1.0 })
                .collect(),
            va_rad: theta,
            bus_kinds: part.kinds.clone(),
            p_injection_pu: p_calc,
            q_injection_pu: vec![0.0; n],
            gen_p_pu: gen_p,
            gen_q_pu: gen_q,
            branch_flows,
            convergence: Convergence {
                iterations: 1,
                max_mismatch_pu: residual,
                tolerance_pu: f64::NAN,
                mismatch_history: vec![residual],
            },
            notices,
        })
    }
}

/// Convenience: validate, prepare and solve a DC power flow in one call.
pub fn solve_dc(net: &Network) -> Result<PowerFlowSolution, PowerFlowError> {
    DcPowerFlow::new(net)?.solve(net)
}
