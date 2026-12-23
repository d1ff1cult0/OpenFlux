//! Bus admittance matrix assembly.
//!
//! # Formulation
//!
//! Each in-service branch `k` from bus `f` to bus `t` with series admittance
//! `y_s = 1 / (r + jx)`, total charging susceptance `b` and complex tap
//! `N = τ e^{jθ}` contributes the 2×2 block (MATPOWER manual, eq. 3.2–3.3)
//!
//! ```text
//! [I_f]   [ (y_s + jb/2) / τ²     −y_s / conj(N) ] [V_f]
//! [I_t] = [ −y_s / N               y_s + jb/2     ] [V_t]
//!            y_ff                   y_ft
//!            y_tf                   y_tt
//! ```
//!
//! and each in-service shunt adds `g + jb` to its diagonal entry. The matrix
//! `Y` relates bus current injections to bus voltages, `I = Y V`, and the
//! complex power injection is `S = V ∘ conj(Y V)`.
//!
//! Every diagonal entry is stored, even when zero, so that the Jacobian
//! pattern always contains its diagonal blocks.
//!
//! Isolated buses get no contributions (validation guarantees that no
//! in-service branch touches them).

use num_complex::Complex64;
use openflux_core::{BranchId, BusKind, Network};

use crate::sparse::Csr;

/// π-model admittances of one branch (zero for out-of-service branches).
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct BranchAdmittance {
    /// From-bus index.
    pub from: usize,
    /// To-bus index.
    pub to: usize,
    /// `y_ff`.
    pub yff: Complex64,
    /// `y_ft`.
    pub yft: Complex64,
    /// `y_tf`.
    pub ytf: Complex64,
    /// `y_tt`.
    pub ytt: Complex64,
}

impl BranchAdmittance {
    /// Complex power flowing *into* the branch at its from and to ends,
    /// `(S_f, S_t)`, for bus voltages `v` (per unit).
    #[inline]
    pub fn flows(&self, v: &[Complex64]) -> (Complex64, Complex64) {
        let (vf, vt) = (v[self.from], v[self.to]);
        let i_f = self.yff * vf + self.yft * vt;
        let i_t = self.ytf * vf + self.ytt * vt;
        (vf * i_f.conj(), vt * i_t.conj())
    }
}

/// The bus admittance matrix together with per-branch admittances.
#[derive(Clone, Debug)]
pub struct Ybus {
    /// `Y` in CSR format (n × n, all diagonals stored).
    pub matrix: Csr<Complex64>,
    /// Storage position of each diagonal entry `Y_ii`.
    pub diag_pos: Vec<usize>,
    /// Admittances of every branch, in network order.
    pub branches: Vec<BranchAdmittance>,
    /// Shunt admittance at each bus.
    shunts: Vec<Complex64>,
    /// Branches at each bus, in service or not: bus `i` has those at
    /// `incident[incident_ptr[i]..incident_ptr[i + 1]]`.
    incident_ptr: Vec<u32>,
    incident: Vec<u32>,
}

/// Computes the π-model admittances of a branch.
pub fn branch_admittance(br: &openflux_core::Branch) -> BranchAdmittance {
    let (from, to) = (br.from.index(), br.to.index());
    if !br.in_service {
        let z = Complex64::new(0.0, 0.0);
        return BranchAdmittance {
            from,
            to,
            yff: z,
            yft: z,
            ytf: z,
            ytt: z,
        };
    }
    let ys = Complex64::new(1.0, 0.0) / Complex64::new(br.r_pu, br.x_pu);
    let n = Complex64::from_polar(br.tap_ratio, br.phase_shift_rad);
    let ytt = ys + Complex64::new(0.0, br.b_pu / 2.0);
    BranchAdmittance {
        from,
        to,
        yff: ytt / (br.tap_ratio * br.tap_ratio),
        yft: -ys / n.conj(),
        ytf: -ys / n,
        ytt,
    }
}

/// Shunt admittance at each bus.
fn bus_shunts(net: &Network) -> Vec<Complex64> {
    let mut shunts = vec![Complex64::new(0.0, 0.0); net.buses().len()];
    for sh in net.shunts() {
        if sh.in_service && net.bus(sh.bus).kind != BusKind::Isolated {
            shunts[sh.bus.index()] += Complex64::new(sh.g_pu, sh.b_pu);
        }
    }
    shunts
}

impl Ybus {
    /// Assembles `Y` for a network. The network must be free of validation
    /// errors (in particular, no zero-impedance in-service branch).
    pub fn build(net: &Network) -> Self {
        let n = net.buses().len();
        let branches: Vec<BranchAdmittance> =
            net.branches().iter().map(branch_admittance).collect();
        let mut triplets = Vec::with_capacity(n + 4 * branches.len());
        // Also where there is no shunt, so that every diagonal entry is stored.
        let shunts = bus_shunts(net);
        for (i, &y) in shunts.iter().enumerate() {
            triplets.push((i, i, y));
        }
        for (b, br) in branches.iter().zip(net.branches()) {
            if !br.in_service {
                continue;
            }
            triplets.push((b.from, b.from, b.yff));
            triplets.push((b.from, b.to, b.yft));
            triplets.push((b.to, b.from, b.ytf));
            triplets.push((b.to, b.to, b.ytt));
        }
        let mut incident_ptr = vec![0u32; n + 1];
        for b in &branches {
            incident_ptr[b.from + 1] += 1;
            incident_ptr[b.to + 1] += 1;
        }
        for i in 0..n {
            incident_ptr[i + 1] += incident_ptr[i];
        }
        let mut next = incident_ptr.clone();
        let mut incident = vec![0u32; 2 * branches.len()];
        for (k, b) in branches.iter().enumerate() {
            for i in [b.from, b.to] {
                incident[next[i] as usize] = k as u32;
                next[i] += 1;
            }
        }
        let matrix = Csr::from_triplets(n, n, triplets);
        let diag_pos = (0..n)
            .map(|i| matrix.position(i, i).expect("diagonal is always stored"))
            .collect();
        Self {
            matrix,
            diag_pos,
            branches,
            shunts,
            incident_ptr,
            incident,
        }
    }

    /// The branches at bus `i`, in service or not, by index.
    pub(crate) fn branches_at(&self, i: usize) -> &[u32] {
        &self.incident[self.incident_ptr[i] as usize..self.incident_ptr[i + 1] as usize]
    }

    /// Takes over the present parameters and status of the branches `changed`,
    /// which must have been in service when the matrix was built. The pattern
    /// stays; affected entries are summed again, so no rounding error of the
    /// old value remains.
    pub(crate) fn refresh(&mut self, net: &Network, changed: &[BranchId]) {
        for &id in changed {
            self.branches[id.index()] = branch_admittance(&net.branches()[id.index()]);
        }
        for &id in changed {
            let BranchAdmittance { from, to, .. } = self.branches[id.index()];
            for i in [from, to] {
                let other = from + to - i;
                let mut own = self.shunts[i];
                let mut mutual = Complex64::new(0.0, 0.0);
                for &k in self.branches_at(i) {
                    let b = &self.branches[k as usize];
                    let (y_ii, y_ij, j) = if b.from == i {
                        (b.yff, b.yft, b.to)
                    } else {
                        (b.ytt, b.ytf, b.from)
                    };
                    own += y_ii;
                    if j == other {
                        mutual += y_ij;
                    }
                }
                let p = self.diag_pos[i];
                *self.matrix.value_mut(p) = own;
                let p = self
                    .matrix
                    .position(i, other)
                    .expect("in-service branches are in the pattern");
                *self.matrix.value_mut(p) = mutual;
            }
        }
    }

    /// [`Self::refresh`], if shunts at the ends of these branches changed as well.
    pub(crate) fn refresh_with_shunts(&mut self, net: &Network, changed: &[BranchId]) {
        self.shunts = bus_shunts(net);
        self.refresh(net, changed);
    }

    /// Bus current injections `I = Y V`.
    pub fn currents(&self, v: &[Complex64]) -> Vec<Complex64> {
        let m = &self.matrix;
        (0..m.nrows())
            .map(|i| m.row_range(i).map(|p| *m.value(p) * v[m.col(p)]).sum())
            .collect()
    }

    /// Bus complex power injections `S = V ∘ conj(Y V)`.
    pub fn power_injections(&self, v: &[Complex64]) -> Vec<Complex64> {
        self.currents(v)
            .iter()
            .zip(v)
            .map(|(i, v)| v * i.conj())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use openflux_core::{Branch, Bus, Shunt};

    fn c(re: f64, im: f64) -> Complex64 {
        Complex64::new(re, im)
    }

    fn close(a: Complex64, b: Complex64) -> bool {
        (a - b).norm() < 1e-12
    }

    #[test]
    fn line_and_shunt_entries_match_hand_calculation() {
        let mut net = Network::new("t", 100.0);
        let a = net.add_bus(Bus::new(1, BusKind::Slack, 1.0)).unwrap();
        let b = net.add_bus(Bus::new(2, BusKind::Pq, 1.0)).unwrap();
        net.add_branch(Branch::line(a, b, 0.0, 0.5, 0.2)).unwrap(); // ys = -2j
        net.add_shunt(Shunt::new(b, 0.1, 0.3)).unwrap();
        let y = Ybus::build(&net);
        let m = &y.matrix;
        assert!(close(*m.get(0, 0).unwrap(), c(0.0, -2.0 + 0.1)));
        assert!(close(*m.get(0, 1).unwrap(), c(0.0, 2.0)));
        assert!(close(*m.get(1, 0).unwrap(), c(0.0, 2.0)));
        assert!(close(*m.get(1, 1).unwrap(), c(0.1, -2.0 + 0.1 + 0.3)));
    }

    #[test]
    fn phase_shifting_transformer_is_non_symmetric() {
        let mut net = Network::new("t", 100.0);
        let a = net.add_bus(Bus::new(1, BusKind::Slack, 1.0)).unwrap();
        let b = net.add_bus(Bus::new(2, BusKind::Pq, 1.0)).unwrap();
        let shift = 0.1_f64;
        net.add_branch(Branch::transformer(a, b, 0.0, 0.25, 0.95, shift))
            .unwrap();
        let y = Ybus::build(&net);
        let ys = c(0.0, -4.0);
        let n = Complex64::from_polar(0.95, shift);
        let m = &y.matrix;
        assert!(close(*m.get(0, 0).unwrap(), ys / (0.95 * 0.95)));
        assert!(close(*m.get(0, 1).unwrap(), -ys / n.conj()));
        assert!(close(*m.get(1, 0).unwrap(), -ys / n));
        assert!(close(*m.get(1, 1).unwrap(), ys));
        // Lossless branch with a phase shifter: no active power is lost.
        let v = [
            Complex64::from_polar(1.0, 0.0),
            Complex64::from_polar(0.98, -0.05),
        ];
        let (sf, st) = y.branches[0].flows(&v);
        assert!((sf.re + st.re).abs() < 1e-12);
    }

    #[test]
    fn out_of_service_branch_contributes_nothing() {
        let mut net = Network::new("t", 100.0);
        let a = net.add_bus(Bus::new(1, BusKind::Slack, 1.0)).unwrap();
        let b = net.add_bus(Bus::new(2, BusKind::Pq, 1.0)).unwrap();
        let mut br = Branch::line(a, b, 0.01, 0.1, 0.02);
        br.in_service = false;
        net.add_branch(br).unwrap();
        let y = Ybus::build(&net);
        assert_eq!(y.matrix.nnz(), 2, "only the stored zero diagonals remain");
        assert!(close(y.branches[0].yff, c(0.0, 0.0)));
    }
}
